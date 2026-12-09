# Outstand Facebook and Instagram integration

## Provider configuration

Outstand Managed Keys is the only Facebook and Instagram authorization and publishing provider. For local development without Outstand credentials, set `OUTSTAND_ENABLED=false`; Facebook/Instagram connection endpoints then respond as unavailable and make no Outstand requests. To use those endpoints, set `OUTSTAND_ENABLED=true`, `OUTSTAND_API_BASE_URL`, `OUTSTAND_API_KEY`, `OUTSTAND_WEBHOOK_SECRET`, and a 32-byte `PLATFORM_CREDENTIAL_ENCRYPTION_KEY` (hex or base64). Startup validates all four required values when Outstand is enabled. No Meta App ID, App Secret, Graph API version, or Instagram Login configuration is used by platform connections. Facebook login used for Postinmore authentication is a separate identity integration and remains configured with `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, and `FACEBOOK_OAUTH_REDIRECT_URI`.
## Account connection endpoints

All starts require authentication, `x-organization-id`, membership, and `CONNECT_INTEGRATIONS` permission. The organization UUID is the Outstand `tenant_id`; it is resolved from the authenticated organization context, not accepted from the request body.

| Method and path | Behavior |
| --- | --- |
| `POST /v1/platform-connections/facebook/start` | Creates a 30-minute attempt and returns `{ attemptId, authorizationUrl, expiresInSeconds }`. The URL comes from Outstand `POST /v1/social-networks/facebook/auth-url`. |
| `GET /v1/platform-connections/outstand/facebook/callback` | Accepts the Outstand `flow` and Facebook `session`, retrieves pending Pages server-side, stores the session encrypted, then redirects to `/settings/connections?provider=facebook&status=select&attemptId=...`. |
| `GET /v1/platform-connections/facebook/pending/:attemptId` | Returns the attempt owner's available Page IDs, names, and profile image URLs. Requires the initiating user and organization. |
| `POST /v1/platform-connections/facebook/pending/:attemptId/finalize` | Accepts `{ "selectedPageIds": ["..."] }`, validates IDs against the stored pending list, then calls Outstand's finalize endpoint. |
| `POST /v1/platform-connections/instagram/start` | Creates a 30-minute attempt and returns the Outstand authorization URL. |
| `GET /v1/platform-connections/outstand/instagram/callback` | Validates `success`, `account_id`, `network_unique_id`, and `username`, then verifies that account through Outstand's tenant-filtered account list before storing it and redirecting to the frontend. |
| `DELETE /v1/organizations/current/platform-accounts/:accountId` | Requires `MANAGE_DESTINATIONS`; disconnects the provider account, clears assignment and credentials, and cancels pending jobs. Published history remains. |

Outstand documents `redirect_uri` as the final application destination and supports `tenant_id`. The backend places its opaque attempt UUID in the callback URL as `flow`. Facebook's `session` stays encrypted in Postinmore and is never returned to the browser. The frontend receives only the Postinmore `attemptId` and can retrieve the Page list with its own authenticated session.

### Outstand requests used

Authorization URL:

```http
POST /v1/social-networks/{facebook|instagram}/auth-url
Authorization: Bearer OUTSTAND_API_KEY
Content-Type: application/json
```

```json
{
  "redirect_uri": "https://api.example.com/v1/platform-connections/outstand/facebook/callback?flow=<attempt-uuid>",
  "tenant_id": "<organization-uuid>",
  "force_account_selection": true
}
```

Facebook's callback sends `session`; the backend uses `GET /v1/social-accounts/pending/{sessionToken}` and `POST /v1/social-accounts/pending/{sessionToken}/finalize` with `{ "selectedPageIds": ["..."] }`. Both require the API key. The pending response has `{ success, data: { network, expiresAt, availablePages } }`; finalization returns `connectedAccounts`.

Instagram's callback carries `success`, `account_id`, `network_unique_id`, and `username`. The backend verifies all stable identifiers against `GET /v1/social-accounts?tenantId=<organization-uuid>&network=instagram`. Only account records matching that tenant and network can be attached.

After Facebook finalization, returned Outstand account IDs are checked against the tenant-filtered account list and the selected Facebook Page IDs. If several Pages are selected, the first is assigned to the initiating member; additional Pages stay organization-owned and can be assigned through Postinmore's normal destination-assignment endpoints. This preserves the one-account-per-platform member assignment rule.

## Publishing and scheduling

The existing Postinmore scheduler still owns scheduled jobs and executes them when due. The Outstand adapter sends one account per Postinmore destination with the documented `POST /v1/posts` shape:

```json
{
  "accounts": ["<stored Outstand account id>"],
  "containers": [
    {
      "content": "Post text",
      "media": [
        { "url": "https://<temporary-signed-s3-url>", "filename": "image.jpg" }
      ]
    }
  ]
}
```

Postinmore creates media URLs when the job executes, so a scheduled post does not use a URL generated when it was first scheduled. Outstand's response must contain the exact account ID and network; its documentation says unresolved account IDs can otherwise be silently dropped. The job stays `AWAITING_CONFIRMATION` after Outstand accepts it. It becomes `PUBLISHED` or `FAILED` from per-account results received by webhook or the existing controlled status poll through `GET /v1/posts/{postId}`.

The adapter currently publishes the text and media represented in Postinmore's content model. The existing model does not carry an explicit Reel, Story, carousel, link attachment, alt-text, or cover-image intent. Those formats are therefore not inferred or emitted. Extend the Postinmore content contract and validate each format before enabling those payload overrides.

## Webhooks

Configure an HTTPS endpoint at `POST /v1/webhooks/outstand` in the Outstand dashboard, subscribe to `post.published`, `post.error`, and (optionally) `post.deleted`, and set the same signing secret as `OUTSTAND_WEBHOOK_SECRET`.

Outstand signs the exact raw request bytes with HMAC-SHA256 in `X-Outstand-Signature: sha256=<hex>`. The route verifies the raw body before processing and deduplicates by SHA-256 digest. `post.published` account results are applied independently; account errors fail only that destination. Failed receipt processing remains retryable. The current Postinmore job model has no deleted state, so `post.deleted` is acknowledged and deduplicated without changing its historical successful result.

## Disconnect and migration

Outstand disconnection uses its documented `DELETE /v1/social-accounts/{id}` operation. A provider 404 is treated as already disconnected. Postinmore then marks its account `DISCONNECTED`, clears credentials and assignments, and cancels queued or awaiting jobs. The internal account and publication history remain. Native and Outstand account provider identities are never automatically converted; reconnecting a legacy Facebook or Instagram account updates that same Postinmore account record to Outstand when its stable platform account ID matches.

The cleanup migration disables legacy native Facebook and Instagram account records while preserving their internal IDs and published history. Reconnect through Outstand to reactivate the same Postinmore account record where the stable platform account ID matches. Still-queued legacy jobs move to `REQUIRES_MANUAL_ACTION`; they are never silently resubmitted.

## Manual verification

1. Configure the Outstand Managed Keys API key and scopes. No Meta BYOK credentials are sent to Outstand.
2. Set the required environment variables and deploy the migration `20261208150000_outstand_provider_foundation and 20261208170000_remove_legacy_meta_native`.
3. Configure an Outstand webhook with its signing secret and use Outstand's webhook test action.
4. Start a Facebook connection. Confirm the browser returns to the Page-selection state without a `session` in its URL; inspect the pending endpoint and finalize one or more Pages.
5. Start an Instagram Business or Creator connection. Confirm the backend verifies its tenant, account ID, network, and stable Instagram ID before returning `connected`.
6. Confirm each connected account appears in the existing organization account list and capability response, with no Outstand or Meta token exposed.
7. Publish one immediate text post and one image post to each platform. Confirm jobs remain awaiting confirmation until a per-account webhook or poll result arrives.
8. Schedule a post through Postinmore and confirm it is submitted only when its Postinmore job is due.
9. Deliver duplicate and invalid-signature webhook requests. A valid duplicate should be acknowledged without repeating job state changes; invalid signatures should receive 401.
10. Disconnect a test account and confirm queued jobs are cancelled, assignments are removed, and existing history remains readable.

Outstand API behavior referenced here was checked against its [backend integration](https://www.outstand.so/docs/backend-integration), [Facebook configuration](https://www.outstand.so/docs/configurations/facebook), [Instagram configuration](https://www.outstand.so/docs/configurations/instagram), [authentication URL](https://www.outstand.so/docs/get-social-network-authentication-url), [pending connection](https://www.outstand.so/docs/get-pending-connection-details), [finalization](https://www.outstand.so/docs/finalize-pending-connection), [posting](https://www.outstand.so/docs/create-a-post), [post lifecycle](https://www.outstand.so/docs/post-lifecycle), [webhook](https://www.outstand.so/docs/webhooks), and [disconnect](https://www.outstand.so/docs/delete-a-social-account) documentation.
