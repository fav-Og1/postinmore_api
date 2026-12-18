# Product and Backend Architecture

## Product

Postinmore is a multi-tenant SaaS for preparing, reviewing, scheduling, publishing, and tracking content across social networks, community/messaging channels, and publishing platforms. Organizations own content, destinations, memberships, integrations, usage, jobs, audit records, and a subscription. Members work under organization-scoped roles and destination assignments. Paid subscriptions are billed through Paystack; the backend remains the authority for access and entitlements.

## Architecture at a glance

```text
Web client
    │ HTTPS REST /v1 + realtime events
    ▼
Fastify API (local process during development)
    ├── AuthN/AuthZ and tenant policy
    ├── Domain modules: organizations, content, approvals, integrations,
    │   publishing, billing, notifications, analytics, audit
    ├── Platform adapter registry (official APIs only)
    ├── PostgreSQL via Prisma (durable source of truth)
    ├── Redis + BullMQ (durable asynchronous work and retries)
    ├── S3-compatible object storage (media)
    ├── Resend (transactional email)
    └── Paystack (payment execution; verified locally before entitlements)
```

Only local dependencies run in Docker for now: PostgreSQL, Redis, and SeaweedFS with its S3 API. The API and workers run as local Node.js processes. Production adapters can replace SeaweedFS with managed S3-compatible storage without changing domain contracts.

## Architectural boundaries

- **API layer:** versioned Fastify routes, schemas, authentication and request context; controllers remain thin.
- **Domain modules:** business rules and use cases, independent from HTTP and provider SDKs.
- **Persistence:** Prisma repositories and transaction boundaries; PostgreSQL owns durable state and unique constraints.
- **Async execution:** BullMQ jobs carry identifiers, not trusted snapshots. Workers reload records and re-check tenant, approval, plan, permission, capability, and destination eligibility before execution.
- **Adapters:** one adapter per external platform/provider behind typed contracts and a capability registry. Use official documented APIs only; model unsupported and notification-assisted actions distinctly from confirmed publication.
- **Secrets:** environment/config secret manager for runtime keys; encrypted integration credentials and Paystack authorization material in the database. Never return raw credentials to clients or log them.
- **Tenant security:** every organization-owned query is scoped by the active organization and membership permission; user ID alone is never tenant authorization.

## Product domains

1. Identity and sessions: signup, verification, reset, refresh rotation, revocation.
2. Organizations and access: membership, invitations, roles, category permissions, destination assignments.
3. Subscription and entitlements: free daily allowance, paid seat bands, plan catalog, access checks.
4. Content and approvals: canonical content, formatting AST, variants, attachments, versioning, ANY-reviewer workflow.
5. Integrations: connected accounts, encrypted credentials, health, tutorials, capability declarations.
6. Publishing: one job per destination, durable scheduling/retries/idempotency, aggregate status and results.
7. Media and calendar: object storage, processing metadata, time-zone-aware scheduling.
8. Billing: Paystack checkout, verification, webhook inbox, recurring subscriptions, invoices, reconciliation.
9. Usage, analytics, notifications and audit: immutable events and attributable operations.

## Paystack trust boundary

The browser callback is not payment proof. The API creates and stores an internal reference before initialization. Webhooks are signature-checked, durably recorded, deduplicated, and processed asynchronously. The backend verifies the original transaction with Paystack, checks reference, amount and currency, records payment and invoice history, synchronizes provider subscription status, and only then updates local entitlements. Recurring events update the existing organization subscription and append a new transaction/invoice; they do not create a new subscription per renewal.

## Technology and runtime baseline

The supplied requirement baseline is Node.js + TypeScript, Fastify, PostgreSQL + Prisma, Redis + BullMQ, REST `/v1`, OpenAPI, Resend, object storage, and a realtime transport. Runtime dependency versions and compatibility are to be pinned in the implementation milestone after review. Docker image tags for local dependencies are pinned in `docker-compose.yml`.

## Delivery stages

The foundation, Phase 3 identity/organization/RBAC slice, and authentication improvements are implemented: config validation, Fastify/OpenAPI, health routes, Prisma 7/PostgreSQL wiring, user/organization/membership/session/challenge/audit/permission/invitation/platform-account/destination-assignment schema, signup/login, OTP verification, password recovery/change, profile/session endpoints, `/me`, organization listing/creation/update, member listing, category-aware permission policy, audited member-access replacement, invitations, ownership transfer, membership revocation, and transactional destination assignments. The migration is generated but has not been applied because this machine cannot resolve Docker Hub. Content authorization integration and the remaining product domains are queued in [docs/10-implementation-plan.md](docs/10-implementation-plan.md), with tenant isolation, money integrity, and official platform capability verification as release gates.

For requirement-to-file mapping, lifecycle details, security controls, and local setup, see the [documentation index](docs/README.md).

For repository-verified production deployment planning on Coolify, see [Production deployment and architecture assessment](docs/14-production-deployment-architecture.md).
