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
