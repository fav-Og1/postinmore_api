# 11. Content Engine and Publishing

The content engine is built around organization-owned `Content`, immutable `ContentVersion` snapshots, `ContentDestination` selections, and one `PublishingJob` per destination. Each job records its content version, destination, idempotency key, provider reference, attempts, and result. Postinmore owns the schedule, approvals, retry policy, job history, account assignment, and status aggregation.

Facebook and Instagram authorization and delivery use Post for Me through a provider adapter. The connection flow retrieves provider account identity server side and does not persist or expose the returned provider access tokens; publishing uses Postinmore's server-side project key. Facebook login in `/v1/auth/oauth/facebook/*` remains a separate identity sign-in integration. Other publishing channels retain their existing adapters.

Media stays in Postinmore-managed object storage. The publishing worker generates temporary access URLs when a scheduled job executes and supplies those URLs to Post for Me. Post for Me creates the external provider post; Postinmore stores the provider post ID and reconciles its status using the provider post lookup endpoint.

## Current API boundaries

- `POST /v1/platform-connections/facebook/start` and `POST /v1/platform-connections/instagram/start` create a Post for Me account connection and return an authorization URL.
- `GET /v1/platform-connections/post-for-me/callback` receives the configured Post for Me OAuth callback, fetches the connected account details server side, saves its encrypted credentials, then redirects to the application.
- `GET /v1/platform-connections/capabilities` and organization platform-account/assignment APIs expose Postinmore-owned destination information.
- `POST /v1/content/:id/publish` creates immediate or scheduled destination jobs. Post for Me statuses are reconciled by the existing worker scan and `GET /v1/social-posts/{id}`.
- The [Post for Me integration reference](13-post-for-me-integration.md) documents exact routes, data mapping, provider calls, and callback behavior.

## Data cleanup and migration

Migration `20261208170000_remove_legacy_meta_native` preserves existing `PlatformAccount` IDs, relationships, destinations, completed jobs, and publishing history. It disconnects legacy native Facebook/Instagram account rows and clears their old provider credentials. Still-open jobs tied to those accounts move to `REQUIRES_MANUAL_ACTION` and are not silently retried.

Migration `20261212170000_post_for_me_provider` removes legacy provider attempt and webhook tables and replaces the provider-specific account mapping with `providerAccountId`. Existing managed-provider connections are marked disconnected because those account IDs cannot be used with Post for Me. Migration `20261212171000_hold_legacy_provider_jobs` moves open jobs tied to those old accounts to `REQUIRES_MANUAL_ACTION`. Members reconnect through the new flow and review before creating new jobs; published Postinmore history remains.

## Publishing reconciliation

Scheduled jobs use the existing BullMQ scheduler and reconciliation scan. The provider integration does not schedule or approve content on behalf of Postinmore. The prior `PublishingJob.nextStatusCheckAt` mismatch was repaired by migration `20261203143000_repair_publishing_job_runtime_columns`.

## Media processing and publish status lifecycle

Media upload is a direct-to-object-storage flow. `POST /media/upload` creates a `PENDING_UPLOAD` asset and returns a short-lived signed PUT URL (or multipart part URLs); no media bytes pass through the API process. `POST /media/upload/:assetId/complete` verifies object existence, size, and file signature, marks the original `READY`, then enqueues a BullMQ media job. `READY` means the original can be attached and published; it does not mean thumbnails or metadata are ready.

The media worker downloads the original to a temporary local file. For images, Sharp extracts dimensions and writes a WebP thumbnail. For video, `FFPROBE_PATH` extracts container, stream, codec, dimensions, frame rate, and duration; `FFMPEG_PATH` extracts a frame near one-third of the video. Both default to the static binaries bundled by `ffprobe-static` and `ffmpeg-static`, and can be overridden for a system installation. The worker uploads the thumbnail beside the original in object storage, creates/updates the `MediaVariant`, and marks `processingStatus=READY`. Only then do content/media APIs mint a signed thumbnail access URL (15-minute expiry). The original media access URL is generated separately by the publishing worker at execution time (one-hour expiry), so publishing does not depend on thumbnail generation. A failure such as `spawn ffprobe ENOENT` means the worker runtime cannot resolve the configured executable; ensure package installation allowed the `ffmpeg-static` install script or set both executable paths. The asset can still publish, but its thumbnail and metadata remain unavailable until derivative retry succeeds.

Publishing also spans separate steps. The API commits a content/version snapshot and one destination job; BullMQ executes the job and persists a `PublishingAttempt`. Platform adapters persist provider IDs as soon as the provider returns them. An `AWAITING_CONFIRMATION` result stores the external ID/URL and schedules a later reconciliation. It remains `AWAITING_CONFIRMATION` until that later provider lookup confirms completion; the presence of a URL alone is not proof of completed processing. The scheduled job and periodic `reconcilePublishingJobs` scan both recover due checks. YouTube reconciliation calls `videos.list`; TikTok calls its publish status endpoint; Post for Me performs its post lookup. Reconciliation errors are recorded on the job/attempt and should not cause a second upload after a provider ID exists.

Logs at upload/derivative start and completion, provider acceptance, provider status checks, and provider API errors include organization/asset/job identifiers and sanitized stage/status diagnostics. Never log authorization headers, signed storage URLs, upload URLs, or request bodies. When a provider has accepted a post but reconciliation is pending, inspect `PublishingJob.nextStatusCheckAt`, the latest `PublishingAttempt`, its provider response/error, and worker queue health. A stale `AWAITING_CONFIRMATION` row whose due time passed points to a stalled/failed worker or recurring reconciliation scan; an API error on `videos.list` points to reconciliation permissions/quota rather than failure of the original `videos.insert` upload. Queue job IDs are unique per enqueue because completed BullMQ jobs are retained; reusing a fixed ID can silently block later confirmation checks.
