# 11. Content Engine Foundation

**Source references:** Master Backend Prompt §§6–18, 20–24.

## Architecture decision

The content engine is built around organization-owned `Content`, immutable `ContentVersion` snapshots, `ContentDestination` selections, and one `PublishingJob` per destination. The job stores the exact content version selected for delivery and an organization-scoped idempotency key. Tenant ownership is enforced with composite foreign keys to organization-owned content, versions, and platform accounts.

A platform account has a connection mode (`MANUAL_TOKEN` or `OAUTH`). Facebook and Instagram can start with a user-supplied Meta token while app verification is pending. The token is encrypted with AES-256-GCM using a dedicated `PLATFORM_CREDENTIAL_ENCRYPTION_KEY`; it is never returned by account APIs. OAuth connections will use the same account record and replace the connection mode after Meta verification. A token being stored is not a claim that its provider permissions or publishing eligibility have been verified.

Subscription policy comes from the current organization subscription service. Draft creation checks social entitlement, publishing-category restrictions, member permissions, organization account ownership, destination assignment, and active account state. Publish-time checks must repeat these validations because scheduled content can outlive a subscription or assignment.

Media will use a private S3 adapter with browser-to-S3 presigned uploads, verified upload completion, asynchronous thumbnails, and short-lived thumbnail URLs. The application will retain originals and will not stream original media for content cards. Media tables and the storage adapter are the next schema/service phase; no media upload route is enabled yet.

## Implemented in this slice

- `POST /api/v1/content`: creates a version 1 social draft and its selected destination associations.
- `GET /api/v1/content`: organization-scoped cursor pagination.
- `GET /api/v1/content/:id`: organization-scoped details, versions, destinations, and publishing-job history.
- `PUT /api/v1/organizations/current/platform-accounts/:accountId/manual-token`: stores a Facebook or Instagram user token encrypted at rest and returns metadata only.
- Content and job enums/models, account connection mode, credential columns, composite tenant foreign keys, and indexes are in the content foundation migration.

The draft formatter stores a basic paragraph document structure; provider-ready parsing for emphasis, links, mentions, and hashtags is still pending. No platform publication endpoint is exposed until the durable worker and supported adapters are connected.

## Next implementation phases

1. MediaAsset/MediaVariant/ContentMedia models, S3 storage abstraction, direct upload initiation and independent completion verification.
2. Image and video thumbnail/metadata workers, secure thumbnail URLs, media library/search, safe reference-aware deletion.
3. Content edit/version snapshots, variants, approvals tied to a version, approval invalidation, and audit history.
4. Schedule/publish/cancel APIs, persistent BullMQ jobs, subscription rechecks, idempotent quota reservation/finalization, status aggregation, retries and reconciliation.
5. Capability registry and provider contracts, then official adapters for Meta (manual-token and later OAuth), TikTok, X, LinkedIn, and YouTube. Each adapter will only advertise verified account-specific capabilities and will store provider-confirmed IDs/URLs.
6. Integration and concurrency coverage for tenant isolation, subscription enforcement, partial destination success, retries, token renewal, and media lifecycle.

## Paystack webhook finding

The supplied failed event `11b93a00-f989-485d-8fc0-f001cf2c9db9` is a signed `charge.success`, but its local payment transaction is already `FAILED`. The stored checkout expected 2,500,000 NGN while the signed event reports 2,548,224 NGN. The previous worker surfaced only the class name and retried the same definitive conflict five times. The worker now logs a safe `AppError` code and marks permanent 4xx conflicts unrecoverable; a successful charge with a failed local transaction is classified as `PAYMENT_EVENT_DETAILS_MISMATCH` or `PAYMENT_EVENT_CONFLICT`. This event needs provider-side financial reconciliation; it is not safe to activate a subscription because the amounts do not match.
