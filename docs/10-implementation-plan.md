# 10. Implementation Plan and Open Decisions

**Source references:** Master Backend Prompt §§23–24; Paystack Prompt §§23–24.

## Sequence

1. **Architecture baseline:** confirm boundaries, tenant invariants, API versioning, dependency versions, deployment assumptions, and this documentation set.
2. **Foundation:** initialize pinned TypeScript dependencies, config validation, Fastify app, health endpoints, OpenAPI, Prisma connection, structured logging, and error model.
3. **Identity and tenant security:** users, sessions, OTP/email, organizations, memberships, policies, invitations, and tenant-isolation coverage.
4. **Plan and entitlement foundation:** configurable plan catalog, seat bands, free allowance reservations/finalization, permission/capability policy.
5. **Content and approval:** normalized content model, variants, media metadata, versioning, approval ANY semantics, audit history.
6. **Integration framework:** capability registry, encrypted connection credentials, tutorials, adapter contract, first explicitly selected official integrations.
7. **Publishing foundation:** per-destination jobs, BullMQ, idempotency, scheduling, retries, status aggregation, results, usage and realtime updates.
8. **Paystack phases 1–3:** plan configuration, client/customer service, internal reference, checkout initialization.
9. **Paystack phases 4–7:** callback status and verification, signed webhook inbox, initial fulfillment, reusable authorization/recurring sync.
10. **Paystack phases 8–10:** renewal/failure/invoice/cancellation, plan changes/grace policy, history/notifications/reconciliation.
11. **Readiness:** concurrency, tenant-isolation, provider contract and security coverage; backup/restore, monitoring, operational runbooks.

## Progress

- **Architecture baseline:** complete and approved by the user.
- **Foundation:** code and migration generated; TypeScript build and initial API tests pass. Docker-backed migration application remains pending because the Docker registry cannot resolve from this machine.
- **Identity starter:** signup with automatic owner organization, login, access/refresh sessions with rotation, email OTP verification, password reset/change, profile, and `/me` are implemented. End-to-end database/email verification awaits the local services and Resend credentials.
- **Organization and Phase 3 RBAC:** list/create/update organization and list members are implemented. `x-organization-id` is the active tenant context. Permission/category-role persistence, an audited replacement endpoint, and a pure authorization policy are implemented. Invitations support owner/admin creation, private listing, cancellation, email delivery, and authenticated email-matched acceptance. Owner-only ownership transfer, audited membership revocation, platform-account registration/listing, and transactional one-account-per-platform destination assignments are implemented. Authorization still needs integration with future content/publishing routes.
- **Phase 4 foundation:** environment-configured plan catalog, organization subscription state, billing customer records, payment transactions, free-plan usage reservations/finalization, 7-day grace entitlement evaluation, USD/NGN checkout selection, and Paystack checkout initialization are implemented. Verification, webhook fulfillment, renewal lifecycle, cancellation, and plan-change reconciliation remain.
- **Authentication improvements:** API routes are composed under `/v1`, login/signup set HttpOnly access and refresh cookies, `/v1/auth/me` is the user-details source, refresh uses the refresh cookie, Google/Facebook/TikTok OAuth redirects are implemented, password complexity is validated, and public/auth routes retain rate limits.
- **Content foundation:** organization-scoped content drafts, version 1 snapshots, destination associations, details/list APIs, subscription and assignment checks, publishing-job schema, manual Facebook/Instagram token storage encrypted at rest, and OAuth-ready account mode are implemented in [docs/11-content-engine-foundation.md](11-content-engine-foundation.md). The migration is applied locally. Media/S3, editing and approval workflows, scheduling/worker execution, actual platform adapters, and remaining publication APIs are still to be implemented.
- **Paystack webhook recovery:** safe AppError codes now appear in worker logs; definitive 4xx failures stop retrying. The reported successful charge conflicts with a locally failed checkout and the signed amount differs from the checkout amount, so it remains subject to provider-side reconciliation.
- **Remaining:** media/S3, approvals, content edits/version invalidation, scheduling and publishing workers, Meta/TikTok/X/LinkedIn/YouTube adapters, recurring Paystack lifecycle reconciliation, and production-readiness work.

## Decisions required before related code

- Product name/package naming and supported Node.js LTS runtime.
- Exact pinned dependency versions and module system.
- Realtime transport and client authentication model.
- Database migration/deployment approach and whether API and worker are separate processes.
- Default timezone/calendar definition for free daily allowance.
- Grace-period length and precise entitlements during grace; do not silently assume zero or an arbitrary duration.
- Plan amounts, supported currencies, Paystack plan-code ownership, and price version effective dates.
- Upgrade/downgrade proration and effective-date policy; cancellation/resume semantics supported by current Paystack operations.
- Initial platform integration priority, OAuth review readiness, and verified API capability per platform.
- Media limits, retention, scanning, and object storage production provider.
- Audit and billing retention requirements.

## Billing implementation order from the payment prompt

1. Data model, plans, and price configuration.
2. Paystack client and customer management.
3. Internal references and checkout initialization.
4. Callback and transaction verification.
5. Signature validation and durable webhook inbox.
6. Initial payment fulfillment and activation.
7. Reusable authorization and subscription synchronization.
8. Renewal, failure, invoice, cancellation events.
9. Plan changes, capacity, and grace policy.
10. History, invoices, notifications, reconciliation.
11. Security, concurrency, and production readiness.

## Documentation maintenance

Keep this implementation plan and [docs/README.md](README.md) index updated as milestones land. Every implementation doc must include its title and source prompt section references, and point to the concrete code files that implement the behavior. New docs receive the next `NN-` prefix; do not renumber existing documentation.
