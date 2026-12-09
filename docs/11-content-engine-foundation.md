# 11. Content Engine and Publishing

The content engine is built around organization-owned `Content`, immutable `ContentVersion` snapshots, `ContentDestination` selections, and one `PublishingJob` per destination. Each job records its content version, destination, idempotency key, provider reference, attempts, and result. Account, job, destination, and history rows retain Postinmore IDs and tenant ownership.

Facebook and Instagram authorization and delivery use Outstand Managed Keys. Native Meta page OAuth, Instagram Login, Meta token discovery/manual token entry, and Instagram tester onboarding are removed. The Outstand account identifier and provider are stored on the shared `PlatformAccount`; Postinmore never stores Facebook or Instagram provider access tokens. Other channels continue to use shared encrypted token columns where their OAuth/publishing adapters require them. Facebook login in `/v1/auth/oauth/facebook/*` remains an identity sign-in integration only.

Media stays in Postinmore-managed S3-compatible storage. The publishing worker generates temporary access URLs when each scheduled job executes. Postinmore remains responsible for approvals, scheduling, retries, idempotency, publishing history, account assignment, and status aggregation.

## Current API boundaries

- `POST /v1/platform-connections/facebook/start` and `POST /v1/platform-connections/instagram/start` create Outstand authorization attempts and return an authorization URL.
- Outstand callback routes redirect the browser to the frontend connections page. Facebook returns a Page-selection state; Instagram returns a connected state after server-side account verification.
- `GET /v1/platform-connections/facebook/pending/:attemptId` and `POST /v1/platform-connections/facebook/pending/:attemptId/finalize` implement server-side Page selection/finalization.
- `GET /v1/platform-connections/capabilities` and organization platform-account/assignment APIs expose only Postinmore-owned destination information.
- `POST /v1/content/:id/publish` creates immediate or scheduled destination jobs; Outstand posts are reconciled by webhook and server-side status polling.
- See [the Outstand frontend contract](outstand-meta-frontend-contract.md) for exact request/response examples, media usage, redirects, assignment and posting contracts.

## Data cleanup and migration

Migration `20261208170000_remove_legacy_meta_native` preserves existing `PlatformAccount` IDs, relationships, destinations, completed jobs, and publishing history. It disconnects legacy native Facebook/Instagram account rows and clears their old provider credentials. Still-open jobs tied to those accounts move to `REQUIRES_MANUAL_ACTION` and are not silently retried. It drops only the temporary `MetaTokenDiscovery` and `InstagramTesterRequest` tables and removes Instagram Login-only account fields. Generic encrypted credential fields remain because other channel providers use them.

The migration follows `20261208150000_outstand_provider_foundation`. Both are pending in the local database and must be deployed in order before the new schema code is rolled out.

## Publishing reconciliation incident record

The prior `PublishingJob.nextStatusCheckAt` mismatch was repaired by migration `20261203143000_repair_publishing_job_runtime_columns`. Scheduled jobs use the existing BullMQ scheduler and reconciliation scan; no second scheduler is introduced for Outstand.
