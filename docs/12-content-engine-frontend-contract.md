# Content Engine API Contract for Frontends

All paths below are relative to `/api/v1` (the server also serves the versioned routes at `/v1`). Send the signed-in user's normal bearer token or access-token cookie. Every organization-scoped request must include `x-organization-id: <uuid>`. Send and accept JSON except when uploading bytes directly to a returned object-storage URL.

Errors use `{ "error": { "code": string, "message": string, "requestId": string, "details"?: object } }`. Treat `error.code` as stable UI logic and `message` as display text. Permission, plan, media, approval, and stale-version checks can reject a request; do not optimistically move a content item to a later status until the API responds.

## Dashboard overview

### `GET /dashboard/overview?date=YYYY-MM-DD&timeZone=America%2FLos_Angeles`

Requires the authenticated member's `x-organization-id` header and `VIEW_CONTENT` permission. Both query parameters are optional; omitted values use the organization's timezone and today's local date.

Returns `generatedAt`, organization/date context, the signed-in member's display name, 30-day published/failed success metrics, scheduled count, pending approvals, a 14-day daily publishing series, up to eight jobs scheduled for the selected local day, recent organization audit activity, and workspace health. Workspace health includes current tier/status, active member use/capacity, and media bytes used/configured limit. Publishing limit is `null` because current plans do not define a monthly post cap; clients should not display a made-up quota.

The endpoint is a dashboard snapshot. Refresh it when the page opens and after publishing, approval, member, or billing actions. Use content detail for live per-destination publish state.

## Recommended UI flow

1. Fetch organization platform accounts and publishing capabilities.
2. Connect Facebook/Instagram through Post for Me; use the generic publishing OAuth flow for TikTok/YouTube/LinkedIn/X.
3. Keep selected files in browser memory while composing. Upload them only after the user chooses Post now, Schedule post, or Save as draft.
4. Once uploads are `READY`, call `POST /content/actions` to commit the selected action. The service attaches media and content, applies approval policy, and creates publishing jobs when approved.
5. Poll content detail for per-destination job status and display the returned stage/job states.
6. Allow cancellation while a destination job remains `PENDING` or `SCHEDULED`.

## Organization channels

### `GET /organizations/current/platform-accounts`

Lists active destination accounts. Response objects include `id`, `platform`, `externalAccountId`, `displayName`, `status`, and `createdAt`. The encrypted credentials are never returned.

### Member channel slots

Any active organization member can connect channels. Each member has one permanent slot per platform per organization. The same organization channel can be selected by more than one member; first-time linking by another member does not replace the organization's existing channel credential. A member can reauthorize the same account, but selecting a different account for a platform returns `409 PLATFORM_ACCOUNT_LOCKED`. Slots are tied to the user's organization membership identity and survive membership removal/rejoin; there is no admin override or transfer.

### Registering other channel accounts

`POST /organizations/current/platform-accounts` is reserved for supported non-Facebook/non-Instagram channels. Its request includes `platform`, `externalAccountId`, and `displayName`; the route rejects `FACEBOOK` and `INSTAGRAM`. Use the Post for Me connection flow below for those two platforms.
### Facebook and Instagram connections: Post for Me

Facebook and Instagram connect through Post for Me. Do not submit Meta access tokens or call native Facebook/Instagram publishing OAuth endpoints. Start OAuth with `POST /platform-connections/facebook/start` or `POST /platform-connections/instagram/start`; follow the returned `authorizationUrl`, then refetch capabilities after the provider callback returns to the application. See [the Post for Me integration reference](13-post-for-me-integration.md) for response shapes and account behavior.

The short flow is: request an authorization URL, navigate the browser to it, handle the API callback redirect to `/social-accounts/confirmed`, and refetch capabilities and organization platform accounts. The callback verifies the returned accounts server side and does not expose provider tokens to the browser.
### Separate publishing OAuth: `GET /platform-connections/oauth/:platform/start`

`:platform` is `tiktok`, `youtube`, `linkedin`, or `x`. This is deliberately separate from login OAuth so the user can authorize a different posting account. The authenticated endpoint returns:

```json
{ "authorizationUrl": "https://...", "expiresInSeconds": 600 }
```

All active organization members can start this flow; `CONNECT_INTEGRATIONS` permission is not required. Open `authorizationUrl` in a popup or top-level browser navigation. The provider redirects to the registered API callback. The callback validates and consumes the one-time state, exchanges the code server-side, identifies the selected provider account, locks or reuses that member's platform slot, encrypts credentials, and returns `{ "connected": true, "account": { ...safe account metadata... } }`. If the callback identifies a different account from an already locked slot, it returns `409 PLATFORM_ACCOUNT_LOCKED`. On popup completion, close it and refetch capabilities/accounts. Do not send callback codes to the normal login OAuth endpoints.

Register the exact callback URIs from `.env.example` in each provider console and configure its credentials and `PLATFORM_CREDENTIAL_ENCRYPTION_KEY` on the backend.

The authorization request asks LinkedIn for `openid profile w_member_social`; `w_member_social` is the Share on LinkedIn permission used to publish as the signed-in member. TikTok requests `user.info.basic video.publish`; X requests `users.read tweet.write tweet.read media.write offline.access`; YouTube requests `youtube.upload` and `youtube.readonly` in addition to OIDC profile scopes. Capabilities report missing publishing scopes, and newly authorized accounts retain the requested scopes when a token response omits an explicit scope field.

## Media library

### `POST /media/upload/initiate` → `201`

```json
{ "filename": "launch.mp4", "mimeType": "video/mp4", "size": 28400000 }
```

Small files return `{ "assetId", "status", "uploadType": "PUT", "uploadUrl", "expiresAt" }`. Upload the file bytes to `uploadUrl` with `PUT` and the declared content type. Large files return `uploadType: "MULTIPART"`, `partSize`, `partCount`, and `expiresAt`.

For multipart uploads, request signed part URLs in batches:

### `POST /media/upload/:assetId/parts/sign`

```json
{ "partNumbers": [1, 2, 3] }
```

PUT each part's bytes to the matching `uploadUrl`. Keep the part number and returned S3 `ETag` exactly as sent by storage.

### `POST /media/upload/:assetId/complete`

Single PUT: send `{}`. Multipart:

```json
{ "parts": [
  { "partNumber": 1, "etag": "\"etag-value-from-storage\"" },
  { "partNumber": 2, "etag": "\"another-etag\"" }
] }
```

The API independently checks object size and file signature. Once verified, it returns `{ "assetId", "status": "READY", "processingStatus": "QUEUED" }` and queues metadata/thumbnail generation as background work. `status: READY` means the original is verified and attachable; `processingStatus` reports derivative work (`QUEUED`, `PROCESSING`, `READY`, or `FAILED`). Poll `GET /media/:assetId` for this asset directly. The composer may call the chosen content action as soon as `status` is `READY`; it does not need to wait for thumbnails. Configure object-storage browser CORS to allow PUT and expose `ETag` for multipart completion.

### Supporting media routes

- `GET /media?state=unused|used|processing|all&q=<filename>&cursor=<uuid>&limit=25` — `{ items, nextCursor }`; `state` defaults to `unused`, and thumbnail URLs expire after 15 minutes. Items include `lifecycleState`, `status`, `processingStatus`, `processingError`, and `unusedExpiresAt`. Members see their own uploads; owners/admins and members with `VIEW_CONTENT` can see organization media. `unused` contains READY assets without content references; `used` contains READY assets that have been attached; `processing` includes pending uploads and assets with queued, processing, or failed derivatives; `all` includes every non-deleted item visible to the caller.
- `GET /media/:assetId` — safe metadata, upload `status`, derivative `processingStatus`/`processingError`, and current thumbnail URL.
- `GET /media/:assetId/thumbnail` — `{ url, expiresInSeconds }`, or `404 THUMBNAIL_NOT_READY`.
- `POST /media/upload/:assetId/abort` — abort a pending upload.
- `POST /media/:assetId/retry-processing` — requeue failed thumbnail/metadata processing.
- `DELETE /media/:assetId` — returns `DELETE_PENDING`; `409 MEDIA_IN_USE` means detach it from content first. Actual object deletion is asynchronous.

The composer should keep selected `File` objects in browser memory while the user edits. Opening or closing the composer does not start an upload or create content. Start the upload only after the user chooses **Post now**, **Schedule post**, or **Save as draft**:

1. Show `Uploading media` while calling `POST /media/upload/initiate` and sending bytes directly to the returned object-storage URL (or the signed multipart part URLs).
2. After `POST /media/upload/:assetId/complete`, use its `READY` status to enable content submission. The API has already verified the original; thumbnail/metadata work continues in the background. Poll `GET /media/:assetId` when showing derivative progress. If `processingStatus` is `FAILED`, show `processingError` with Retry (`POST /media/:assetId/retry-processing`) and Remove (`DELETE /media/:assetId`) actions; derivative failure does not make the verified original unattachable.
3. When all selected media have `status: READY`, the frontend calls `POST /content/actions` once with the chosen action and an `idempotencyKey`. Show the returned content/approval/publishing stages. For `PUBLISH_NOW`, poll the returned jobs or `GET /content/:id` and show `Publishing to <platform>` until each job reaches a terminal result. For `SCHEDULE`, show the scheduled time and each job's `SCHEDULED` state. For `DRAFT`, show `Saved as draft`.

To remove an unused verified upload, call `DELETE /media/:assetId`; the API returns `DELETE_PENDING`, and the S3 original and any thumbnail are deleted asynchronously. The caller may delete their own uploads; owners/admins may delete any media that has no active references. Attached assets return `409 MEDIA_IN_USE` while any content record references them.

Supported declared file types: JPEG, PNG, WebP, GIF, MP4, QuickTime/MOV, and WebM, with filename extension matching the MIME type.

## Content drafts and versions

### `POST /content/actions` → `201` for DRAFT, `202` for PUBLISH_NOW or SCHEDULE

This is the composer commit endpoint. It creates no content until called, attaches only READY media in the same transaction as content/version creation, and uses the normal approval policy. `PUBLISH_NOW` creates publishing jobs and queues them immediately after approval; `SCHEDULE` creates scheduled jobs after approval. If review is required, the action is retained on the content and the approved version is automatically queued for the requested time when an assigned reviewer approves it. Use the same idempotency key when retrying the request.

```json
{
  "action": "PUBLISH_NOW",
  "idempotencyKey": "composer-submit-20261209-001",
  "title": "Optional title",
  "body": "Caption for the post",
  "platformAccountIds": ["<account UUID>"],
  "mediaAssetIds": ["<READY media UUID>"]
}
```

For scheduling, use `"action": "SCHEDULE"` and include `"scheduledAt": "2026-12-10T18:30:00Z"`. `scheduledAt` is rejected for the other actions. `DRAFT` saves without creating publishing jobs.

### `POST /content` → `201`

```json
{
  "title": "Optional title",
  "body": "Caption or post text",
  "platformAccountIds": ["<account UUID>"],
  "mediaAssetIds": ["<READY media UUID>"]
}
```

`platformAccountIds` must contain 1–20 unique active organization accounts. `mediaAssetIds` is optional (up to 100), unique, and every ID must be an upload-verified (`status: READY`) media asset in the organization. Derivative processing does not block attachment or publishing.

Members can connect and use their own account slot for each platform within an organization. They see only their connected and assigned accounts in account pickers. Organization owners and admins can see all organization accounts. An account connected by another member is not available for a member's content unless assigned to that member, and a member cannot replace their locked account for that platform.

Media uploaded by a member is visible to that member. Owners/admins can preview all organization media. Attaching a READY asset to a draft, scheduled post, or published post marks it USED permanently; it leaves the default unused picker and is never removed by automatic cleanup. Unused assets expire after `MEDIA_UNUSED_RETENTION_HOURS` (default 24 hours). Cleanup runs in the background and removes original and thumbnail objects only after verifying there are no content references. Explicit deletion returns `409 MEDIA_IN_USE` while content or active publishing jobs reference the asset.

Creating a second organization requires a paid active subscription on every organization the user already owns. Free entitlements (single user and social access) apply only to the user's sole owned organization.

For an existing draft, attach or replace media with `PATCH /content/:id` and `mediaAssetIds`. Upload completion alone does not attach an asset to content. First call `POST /media/upload/:assetId/complete`; once it returns `status: READY`, include its ID in the draft create or edit request. Content list and detail responses include ordered safe media metadata and a short-lived signed `thumbnailUrl` for each attached image or video when its thumbnail is ready. The URL expires after 15 minutes; it is `null` while derivative processing is pending. These responses never expose storage keys. `GET /media/:assetId` can also refresh the thumbnail URL.

### `GET /content?cursor=<uuid>&limit=25`

Returns `{ items, nextCursor, total, page, summary }`. The `library` view and its summary are personal to the signed-in member, including for owners/admins; other views can be organization-wide when the caller has access. Summary status values count content records (not per-destination jobs), so one content item with several failed/manual-action destinations counts once. `needsAttention` counts distinct failed or partially published content items. Each item includes its publishing jobs and each destination's `latestPostUrl`, `latestPublishedPostUrl`, and `publicationLinkStatus`. `latestPostUrl` may belong to a job still awaiting provider confirmation; `latestPublishedPostUrl` is restricted to confirmed published jobs. Use `nextCursor` until `null`.

### `GET /content/:id`

Returns the content record, destination accounts, immutable `versions`, `approvals` and decisions, and `publishingJobs`. `currentVersion` identifies the editable version; `approvedVersion` identifies the version cleared for publishing. A job's `contentVersionId` points to its immutable version, and its `contentVersion.version` identifies that version number. Compare these values to show whether a job is publishing the current and approved version. Direct publish with no required review sets `approvedVersion` without creating a `ContentApproval` row, so `approvals: []` is expected in that case. When review is required, `approvals` contains the approval request and decisions.

Each job has destination, state, provider IDs, `externalPostUrl` when known, error code/message, attempt count, scheduled/published timestamps, and link status. A provider can return a URL before the post is confirmed; display that as a known/pending link, not as proof of publication. `publicationLinkStatus: PENDING` means the provider link has not yet been confirmed as available. `latestPublishedPostUrl` only includes a job whose status is `PUBLISHED`; `latestPostUrl` is the newest known URL regardless of job status. Use the per-job status as the source for whether that destination is scheduled, publishing/awaiting confirmation, published, failed, or requires action. `content.status` is an aggregate across all destination jobs. Refetch after scheduling and poll or refresh while any job is pending, scheduled, processing, or awaiting confirmation.

### `PATCH /content/:id`

Create a new immutable version. Send at least one of `title`, `body`, `platformAccountIds`, `mediaAssetIds`, or `variants`. `variants` is an object keyed by selected platform-account UUID with a text body, e.g. `{ "<account UUID>": "Channel-specific caption" }`. Editing invalidates approvals for the old version and cancels its not-yet-started jobs.

## Approvals

- `PUT /organizations/current/content-approval-policy` — owner/admin: `{ "enabled": true, "reviewerMembershipIds": ["<membership UUID>"] }`.
- `POST /content/:id/submit-for-approval` — submits the current version. Returns `APPROVED` if no review policy applies, otherwise `AWAITING_REVIEW` and an approval ID.
- `POST /content/:id/approval-decision` — `{ "decision": "APPROVED" | "REJECTED", "comment": "Optional" }`; reviewer must be assigned or have approval privileges.

After a content edit, submit the new current version again. A prior approval cannot authorize a later version.

## Publish, schedule, cancel

### `POST /content/:id/publish` → `202`

```json
{ "scheduledAt": "2026-12-04T18:30:00Z", "idempotencyKey": "composer-submit-<stable-client-key>" }
```

`scheduledAt` is required, ISO 8601 with timezone. A timestamp in the past or now is treated as publish now. Returns `{ contentId, scheduledAt, jobs }` (one job per selected account). Repeating the request for the same content version reuses active/published destination jobs. The server rechecks subscription entitlement and exact approved version when each job executes; a scheduled job can therefore stop if the subscription or approval is no longer valid.

### `POST /content/jobs/:jobId/cancel`

No request body. Cancels only queued `PENDING` or `SCHEDULED` jobs. Returns `{ id, status: "CANCELLED" }`; a running or completed job returns `409 PUBLISHING_JOB_NOT_CANCELLABLE`.

Job statuses: `PENDING`, `SCHEDULED`, `PROCESSING`, `AWAITING_CONFIRMATION`, `PUBLISHED`, `FAILED`, `REQUIRES_MANUAL_ACTION`, `CANCELLED`. Content status aggregates destination outcomes (`SCHEDULED`, `PUBLISHING`, `PARTIALLY_PUBLISHED`, `PUBLISHED`, `FAILED`, etc.). Treat `REQUIRES_MANUAL_ACTION` as an operator/user action, not an automatic retry signal.

Provider support is capability-driven. Facebook and Instagram use Post for Me; use the returned capability fields and provider responses for supported text/media combinations. TikTok and YouTube support one video; X supports text with up to four images or one video; LinkedIn supports text with one JPEG, PNG, or GIF image. LinkedIn image posts require upload registration, binary upload, and then post creation. Providers may still reject an account because of media policy, rate limits, or account eligibility.

## UI error handling

- `401`: refresh/re-authenticate the app session.
- `403 SUBSCRIPTION_ENTITLEMENT_REQUIRED`: show plan upgrade state; do not retry automatically.
- `403 ORGANIZATION_PERMISSION_DENIED` / `DESTINATION_NOT_ASSIGNED`: show access/assignment issue.
- `409 CONTENT_APPROVAL_REQUIRED`, `APPROVAL_VERSION_STALE`, `MEDIA_IN_USE`, or `PUBLISHING_JOB_NOT_CANCELLABLE`: refresh relevant content and explain the next action.
- `413 MEDIA_SIZE_LIMIT_EXCEEDED` / `MEDIA_QUOTA_EXCEEDED`: show configured file or organization quota limit.
- Provider errors are visible on the destination's `publishingJob`; preserve the job ID and show its status rather than creating another draft on each retry.

## Current implementation boundaries

There is no dedicated publish-job retry endpoint yet. Failed and uncertain jobs should remain visible in the content detail view; do not silently duplicate a post. Post for Me callbacks redirect to the frontend connections page; refetch organization capabilities and account state on return. See [the Post for Me integration reference](13-post-for-me-integration.md).
