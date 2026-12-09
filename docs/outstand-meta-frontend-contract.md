# Frontend contract: Facebook and Instagram through Outstand

Facebook and Instagram platform authorization and delivery use Outstand Managed Keys. The frontend calls Postinmore APIs only. It must not call Outstand, send Meta access tokens, or receive Outstand session tokens/API keys.

## Request conventions

All authenticated endpoints require the user's normal Postinmore access token and `x-organization-id: <organization-uuid>`. The organization header selects the tenant; the server checks membership and the relevant organization permission. JSON is UTF-8. Routes below include the `/v1` prefix.

## Connection lifecycle

### Capabilities and existing accounts

| Method and path | Request | Response / use |
|---|---|---|
| `GET /v1/platform-connections/capabilities` | Authenticated, organization header | `{ connectionProviders: { FACEBOOK: "OUTSTAND", INSTAGRAM: "OUTSTAND" }, accounts: [...], memberConnections: [...], availableToConnectPlatforms: [...], unconnectedPlatforms: [...] }`. Each account includes Postinmore `id`, `platform`, `provider`, `externalAccountId`, `displayName`, `selectedForCurrentMember`, and capability fields including `connected` and `connectionState`. Use `id` as the Postinmore destination ID. |
| `GET /v1/organizations/current/platform-accounts` | Authenticated, organization header | `{ accounts: [{ id, platform, externalAccountId, displayName, status, createdAt }] }` for active organization accounts. |

For Facebook and Instagram, `connectionState` is `READY` only when the account is active and has an Outstand account mapping. Both platforms report no Meta OAuth scopes because Outstand owns provider authorization.

### Start authorization

| Method and path | Request | Response / next action |
|---|---|---|
| `POST /v1/platform-connections/facebook/start` | Authenticated, organization header, empty body | `{ attemptId, authorizationUrl, expiresInSeconds }`. Requires `CONNECT_INTEGRATIONS` in the social category. Navigate the browser to `authorizationUrl` (top-level or popup). |
| `POST /v1/platform-connections/instagram/start` | Authenticated, organization header, empty body | Same shape and permission as Facebook. Navigate to `authorizationUrl`. |

The backend creates an organization- and user-bound attempt lasting 30 minutes. It passes the organization ID to Outstand as its tenant and places only the opaque attempt ID in the callback `flow` parameter. Starting authorization returns JSON by design; the browser callback is what redirects back to the frontend.

### Callback and redirect states

Outstand redirects to these backend routes; the frontend does not call them:

- `GET /v1/platform-connections/outstand/facebook/callback`
- `GET /v1/platform-connections/outstand/instagram/callback`

After the backend validates the callback and stores the connection state, it issues an HTTP redirect to `APP_BASE_URL/settings/connections`:

- Facebook Page selection: `?provider=facebook&status=select&attemptId=<Postinmore UUID>`
- Instagram connected: `?provider=instagram&status=connected`
- User denial: `?provider=<platform>&status=denied&error=<safe code>`
- Failure: `?provider=<platform>&status=failed&error=<safe Postinmore error code>`

The callback sets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Do not expect or display a JSON callback response. Never put Outstand's Facebook `session` parameter into frontend state or logs. For Facebook, use only the returned Postinmore `attemptId` to load pending Pages.

### Facebook Page selection

| Method and path | Request | Response |
|---|---|---|
| `GET /v1/platform-connections/facebook/pending/:attemptId` | Authenticated, organization header | `{ attemptId, pages: [{ id, name, profilePictureUrl, username }], expiresAt }`. The backend checks the initiating user, organization, and attempt expiry. `id` is the Facebook Page ID used only as a selection key. |
| `POST /v1/platform-connections/facebook/pending/:attemptId/finalize` | Authenticated, organization header; `{ "selectedPageIds": ["<page-id>"] }` (1–50 IDs) | `{ connected: true, accounts: [{ id, platform, displayName }] }`. `id` is the Postinmore platform-account ID. Refetch capabilities and platform accounts after success. |

The backend checks every selected ID against the pending Outstand Page list, finalizes server-side, verifies tenant ownership, and keeps Outstand credentials server-side. For multi-Page selection, the first selected Page is assigned to the initiating member; other selected Pages remain organization accounts available for assignment.

Instagram does not have a separate selection endpoint in this flow. Outstand's callback identifies the account; Postinmore verifies its account and tenant against Outstand's account list, stores the mapping, then redirects with `status=connected`. Refetch capabilities and accounts on return.

### Account assignment and disconnection

| Method and path | Request | Response / use |
|---|---|---|
| `GET /v1/organizations/current/members/:membershipId/destinations` | Authenticated, organization header | Lists destination assignments for that member. |
| `PUT /v1/organizations/current/members/:membershipId/destinations` | `{ "platformAccountIds": ["<Postinmore platform-account UUID>"] }` | Replaces that member's assigned destinations, subject to organization permissions. |
| `DELETE /v1/organizations/current/platform-accounts/:accountId` | Authenticated, organization header | Requires `MANAGE_DESTINATIONS`; returns `{ id, platform, status: "DISCONNECTED" }`. Removes assignments and cancels queued work, while keeping the account record and published history. |

Do not use `POST /v1/organizations/current/platform-accounts` to add Facebook or Instagram. It is for other channels and rejects Facebook/Instagram; those accounts must be created by the Outstand flow.

## Content creation, scheduling, and posting

Use Postinmore's existing media and content APIs. Upload media through `/v1/media/*`, wait until an asset is `READY`, and use its Postinmore `assetId`. Create or edit content with Postinmore platform-account IDs, not Outstand IDs:

```http
POST /v1/content
Content-Type: application/json
x-organization-id: <organization-uuid>
```

```json
{
  "title": "Campaign update",
  "body": "Post text",
  "platformAccountIds": ["<Postinmore platform-account UUID>"],
  "mediaAssetIds": ["<ready media asset UUID>"]
}
```

Response is `201` with the created content and destination records. Read the item with `GET /v1/content/:id`; edit drafts with `PATCH /v1/content/:id`. Existing approval policy applies; submit when required using `POST /v1/content/:id/submit-for-approval`.

Schedule or publish now by setting a due time. A timestamp at or before the current time requests immediate publishing:

```http
POST /v1/content/:id/publish
Content-Type: application/json
x-organization-id: <organization-uuid>
```

```json
{
  "scheduledAt": "2026-12-08T18:00:00.000Z",
  "idempotencyKey": "campaign-2026-12-08-v1"
}
```

The optional idempotency key is 8–255 characters. The route responds `202` with `{ contentId, scheduledAt, jobs }`. Postinmore owns the schedule and submits to Outstand only when each destination job is due. Retrieve job state through `GET /v1/content/:id` or the existing content publishing-history view. Cancel a not-yet-started job with `POST /v1/content/jobs/:jobId/cancel`.

Outstand accepts the saved Outstand account ID and temporary HTTPS media URLs generated by Postinmore's storage adapter. Postinmore stores Outstand's post ID as `providerPostId`, the platform-native post ID as `externalPostId`, and a published URL when provided. The job is initially `AWAITING_CONFIRMATION`; webhook events or the backend's status reconciliation update the final per-destination state to `PUBLISHED`, `FAILED`, or continued `AWAITING_CONFIRMATION`. The frontend should display destination/job states from Postinmore responses and never poll Outstand directly.

The current composer/API contract has generic text and media assets. Do not advertise Stories, Reels, cover images, alt text, or format-specific carousel controls from this integration yet. Outstand receives the current content text and media array; richer formats need explicit Postinmore content fields and validation first. Facebook media and Instagram media combinations are ultimately subject to the returned provider result.

## Removed endpoints

These native Meta endpoints are no longer registered:

- `POST /v1/platform-connections/meta/manual-token/discover`
- `POST /v1/platform-connections/meta/manual-token/complete`
- `PUT /v1/organizations/current/platform-accounts/:accountId/manual-token`
- `POST|GET|DELETE /v1/platform-connections/instagram/onboarding*`
- `GET /v1/platform-connections/instagram/oauth/start`
- `GET /v1/platform-connections/oauth/instagram/callback`
- `GET /v1/platform-connections/instagram/me`
- `GET|PATCH /v1/platform-admin/instagram/tester-requests*` and `POST .../notify-ready`

`/v1/auth/oauth/facebook/*` remains solely for signing into Postinmore with a Facebook identity. It does not connect a Facebook Page or authorize publishing. Generic publishing OAuth remains available for TikTok, YouTube, LinkedIn, and X.
