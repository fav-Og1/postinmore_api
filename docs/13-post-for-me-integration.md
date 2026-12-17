# 13. Post for Me integration and organization membership context

This reference describes Postinmore's Facebook and Instagram adapter using the Post for Me API (`https://api.postforme.dev`). The API contracts were mapped from the Post for Me OpenAPI 3.0 document supplied for this implementation. The provider API and Postinmore endpoints are separate: Post for Me performs account OAuth and delivers a due post, while Postinmore owns content, media records, approvals, scheduling, authorization, job state, retries, and publication history.

## Configuration

Set `POST_FOR_ME_API_BASE_URL` (defaults to `https://api.postforme.dev`), `POST_FOR_ME_API_KEY`, and `PLATFORM_CREDENTIAL_ENCRYPTION_KEY` (32 bytes encoded as hex or base64). Set `POST_FOR_ME_CALLBACK_URL` to the publicly reachable Postinmore callback and configure that exact URL as the project callback in Post for Me. Set `POST_FOR_ME_WEBHOOK_URL` to the public webhook endpoint and register it once with `npm run post-for-me:register-webhook`. Copy the returned secret into `POST_FOR_ME_WEBHOOK_SECRET` and restart the API. Post for Me does not provide webhook management in its dashboard; subscriptions are created through its API. Do not register the same URL twice.

The Post for Me auth URL endpoint does not accept a redirect override when the project uses system credentials, so the dashboard callback must be configured. Do not put provider API keys or account access tokens in browser requests, redirect parameters, logs, or Postinmore responses.

## Postinmore account connection routes

Authenticated start routes require the normal user access token, `x-organization-id`, active membership, and `CONNECT_INTEGRATIONS` in the `SOCIAL` category. The browser follows the returned authorization URL.

| Route | Purpose | Response |
|---|---|---|
| `POST /v1/platform-connections/facebook/start` | Start Facebook OAuth | `{ attemptId, authorizationUrl, expiresInSeconds }` |
| `POST /v1/platform-connections/instagram/start` | Start Instagram OAuth | `{ attemptId, authorizationUrl, expiresInSeconds }` |
| `GET /v1/platform-connections/post-for-me/callback` | Provider project callback; browser is redirected to the application | Redirect to `/social-accounts/confirmed?provider=...&status=connected\|failed&attemptId=...` |
| `POST /v1/platform-connections/post-for-me/webhook` | Verified Post for Me `social.account.created` event | Acknowledge and sync the matching account attempt |
| `GET /v1/platform-connections/capabilities` | Read connected accounts and available platform capabilities | Existing capabilities response, with Facebook and Instagram provider reported as `POST_FOR_ME` |
| `DELETE /v1/organizations/current/platform-accounts/:accountId` | Disconnect an organization account | Existing Postinmore account response |

The callback accepts the provider's `provider`, `isSuccess`, `accountIds`, and optional `error` query parameters. It fetches the returned account IDs from Post for Me, checks platform and the opaque `external_id` connection attempt, and stores account identity on the organization account. Provider access tokens returned in account details are not persisted or returned to the UI; Postinmore uses its server-side project key for provider operations. Facebook may return multiple Pages; the first account fills the initiating member's open platform slot, while additional accounts remain organization-owned and can be assigned through the existing destination assignment UI.

The callback and webhook both validate the attempt's `external_id`, platform, and expiry before syncing. The webhook secret is checked from `Post-For-Me-Webhook-Secret`; repeated events are acknowledged without repeating account creation. After saving the account, the backend publishes the organization-scoped `platform.connection.succeeded` WebSocket event with `{ attemptId, userId, accounts }`. The existing `/v1/notifications/ws?organizationId=...` socket requires an authenticated user who is a member of that organization. The confirmation page can use the event to update connected-account state without repeatedly polling capabilities. The callback result remains available for navigation and recovery after reconnect; handle `status=failed` by showing a retry action, and do not treat query string text as trusted provider diagnostics.

## Membership identity and capabilities

`GET /v1/auth/me` includes a `membership` object on each organization in `organizations`. `GET /v1/organizations/current` returns the same context for the selected organization alongside organization fields and the legacy top-level `role` field. These values are for UI decisions; the server still authorizes each operation.

The current-organization route response schema explicitly includes `membership` so the API contract and OpenAPI output expose the access context. `role` is the organization role (`OWNER`, `ADMIN`, or `MEMBER`); the `membership.role` value is the same role. `membership.capabilities` and `membership.categoryCapabilities` are effective boolean maps. The capability keys are `VIEW_CONTENT`, `CREATE_CONTENT`, `EDIT_CONTENT`, `DELETE_CONTENT`, `SUBMIT_FOR_APPROVAL`, `APPROVE_CONTENT`, `REJECT_CONTENT`, `PUBLISH_NOW`, `SCHEDULE_PUBLISHING`, `MANAGE_DESTINATIONS`, `CONNECT_INTEGRATIONS`, `ASSIGN_DESTINATIONS`, `MANAGE_MEMBERS`, `MANAGE_INVITATIONS`, `MANAGE_SUBSCRIPTION`, `VIEW_ANALYTICS`, and `VIEW_AUDIT_LOGS`.

Example (abbreviated):

```json
{
  "id": "organization-uuid",
  "name": "Acme",
  "role": "ADMIN",
  "membership": {
    "membershipId": "membership-uuid",
    "organizationId": "organization-uuid",
    "userId": "user-uuid",
    "role": "ADMIN",
    "isOwner": false,
    "isAdmin": true,
    "permissions": [],
    "categoryRoles": [],
    "capabilities": { "APPROVE_CONTENT": true, "MANAGE_MEMBERS": true },
    "categoryCapabilities": {
      "SOCIAL": { "APPROVE_CONTENT": true },
      "COMMUNITY_MESSAGING": { "APPROVE_CONTENT": true },
      "PUBLISHING_PLATFORMS": { "APPROVE_CONTENT": true }
    }
  }
}
```

`role`, `isOwner`, and `isAdmin` identify the member's organization role. `permissions` and `categoryRoles` contain explicit grants. `capabilities` provides effective global permission checks; `categoryCapabilities` provides effective permission checks for `SOCIAL`, `COMMUNITY_MESSAGING`, and `PUBLISHING_PLATFORMS`. Owner and admin roles are reflected in the effective capabilities. A reviewer can use approval capabilities without receiving publishing or member-management access. Use these fields to show approval actions, settings, and member controls, but rely on API authorization responses as authoritative.

## Post for Me API mapping

The backend uses bearer authentication with `POST_FOR_ME_API_KEY` for these provider operations:

| Post for Me operation | Postinmore use |
|---|---|
| `POST /v1/social-accounts/auth-url` | Start OAuth with `platform` and the Postinmore connection-attempt UUID as `external_id`; `force_reauth` and `permissions` remain provider options and are not requested unless explicitly configured. |
| `GET /v1/social-accounts?id=...` | Fetch callback account IDs and their provider `id`, platform `user_id`, username, status, access/refresh tokens, expiries, and metadata. |
| `POST /v1/social-accounts/{id}/disconnect` | Disconnect a Post for Me account before Postinmore marks its internal account disconnected. |
| `POST /v1/social-posts` | Create an immediate single-account post with `caption`, `social_accounts`, Postinmore job ID as `external_id`, and media URLs generated for that job. |
| `GET /v1/social-posts/{id}` | Read provider processing state during job reconciliation. |
| `GET /v1/social-post-results?post_id=...&social_account_id=...` | Read the account-specific result after the provider post is processed, including `success`, platform post ID, and URL. |

The provider API also documents media upload URL, social account management, webhook management, and post update/delete operations. Postinmore does not call provider upload endpoints because it stores media itself and supplies temporary HTTPS asset URLs at publish time. It does not use Post for Me scheduling, drafts, or webhooks: publishing jobs enter the provider only when Postinmore's own scheduled worker runs. This keeps approval and schedule changes under Postinmore control.

## Publish lifecycle and failure handling

One Postinmore publishing job produces one Post for Me post for one destination. The adapter records the returned Post for Me post ID as `providerPostId`, sets the job to `AWAITING_CONFIRMATION`, then reconciles status. It sends the Postinmore publishing job ID as the provider `external_id` for correlation. A provider `processed` post is not enough to declare success: Postinmore also checks the account-specific social post result. A failed result fails that destination; a successful result records the platform-native ID and permalink when returned. Other destination jobs retain their own independent outcomes.

Transient lookup and provider failures use the existing publishing worker retry/reconciliation rules. If a create request has an uncertain outcome, use the existing uncertain-job recovery flow and provider `external_id` correlation before attempting another write. Do not enqueue a second independent content schedule at Post for Me. The Postinmore content detail and publishing-history APIs remain the UI source for status.

Post for Me's documented `CreateSocialPostDto` accepts `caption`, optional `scheduled_at`, platform/account configurations, `media`, `social_accounts`, `external_id`, and `isDraft`. The adapter intentionally omits `scheduled_at` and `isDraft`: it creates the post only when the existing Postinmore job is due. Media items use public HTTPS `url` values and an explicit array index to preserve ordering.

## Data model and migration

`PlatformAccount.provider` uses `POST_FOR_ME` for these connections, `providerAccountId` stores the Post for Me social account ID, and `externalAccountId` remains the platform's native account ID. Provider tokens are not needed for the managed API calls and are not retained. Generic encrypted credential columns remain available to the other channel adapters.

Migration `20261212170000_post_for_me_provider` removes legacy provider connection attempts and webhook receipts, renames the provider enum and account mapping, and creates Post for Me connection-attempt records. Existing legacy provider credentials and IDs are not compatible with Post for Me, so those accounts are marked disconnected and need to reconnect. Migration `20261212171000_hold_legacy_provider_jobs` moves pending, scheduled, processing, and awaiting-confirmation jobs tied to those accounts to `REQUIRES_MANUAL_ACTION`. Review the content and create new jobs after reconnecting; previously published Postinmore history remains intact.

## Source API reference

- [Post for Me API docs](https://api.postforme.dev/docs)
- OpenAPI JSON supplied for this implementation: API version `3.0.0`, including `social-accounts`, `social-posts`, `social-post-results`, and media upload URL schemas.
