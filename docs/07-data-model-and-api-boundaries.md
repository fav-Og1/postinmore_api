# 07. Data Model and API Boundaries

**Source references:** Master Backend Prompt §§19–21; Paystack Prompt §§17–19.

## Data modeling rules

Use normalized relational ownership, foreign keys, unique constraints, and indexes. Each tenant-owned row must have direct `organizationId` or be reachable only through an equally scoped, enforced parent. Store timestamps in UTC; preserve user-supplied timezone for schedules. Use integer minor units/decimal-safe arithmetic for money. Treat audit and payment history as append-only except controlled reconciliation corrections.

## Core entities to evaluate

**Product:** User, Session, EmailVerificationChallenge, Organization, Membership, Role/Permission, Invitation, DestinationAssignment, SubscriptionPlan, OrganizationSubscription, UsageReservation/UsageRecord, AuditLog.

**Content:** Content, ContentVersion, ContentVariant, MediaAsset, ContentDestination, ApprovalPolicy, ApprovalRequest, ApprovalDecision, PublishingJob, PublishingAttempt, PlatformAccount/Integration, IntegrationCredential, IntegrationTutorialState, WebhookInboxEvent, Notification.

**Billing:** BillingCustomer, SubscriptionPlan, OrganizationSubscription, PaymentTransaction, PaymentAuthorization, BillingInvoice, PaymentWebhookEvent, SubscriptionChange, BillingAuditEvent. The payment prompt's field lists are minimum design inputs, not a mandate to duplicate plan/subscription rows; refine relationships to avoid conflicting sources of truth.

## Billing uniqueness and relationships

Evaluate unique constraints on `(provider, internalReference)`, `(provider, providerEventId/deduplicationKey)`, provider transaction ID, provider customer code, provider subscription code, and one effective organization subscription (enforced with state-aware transaction/partial index where supported). Index organization + status/time for history and worker queries. The webhook inbox has received, processing, processed, failed/retryable states, attempt count, last error, timestamps, and redacted payload.

## REST boundary

All product APIs live beneath `/v1`, use request/response schemas, authentication and organization context, and generated OpenAPI. Keep controllers thin and authorize every query and mutation. API responses expose safe payment display details (brand/last four/expiry if available), never authorization codes or provider secrets.

Suggested billing routes from the source prompt:

- `GET /billing/overview`, `/plans`, `/subscription`, `/payment-methods`, `/payments`, `/invoices`
- `POST /billing/checkout/initialize`
- `GET /billing/checkout/:reference/status`
- `POST /billing/checkout/:reference/verify`
- `POST /billing/subscription/cancel`, `/resume`, `/change-plan`
- `GET /billing/subscription/management-link`
- `POST /billing/payment-methods/update-link`
- `POST /webhooks/paystack` (provider signature validation, no user session)

Enforce billing permission and organization membership on every billing route except the signed provider webhook.

## Implemented identity and organization routes

- `POST /api/v1/auth/signup`, `/login`, `/logout`, `/refresh`
- `POST /api/v1/auth/email/verify`, `/email/resend`
- `POST /api/v1/auth/password/forgot`, `/password/reset`, `/password/change`
- `GET /api/v1/auth/me`; `PATCH /api/v1/auth/profile`
- `GET /api/v1/organizations`; `POST /api/v1/organizations`
- `GET /api/v1/organizations/current`, `PATCH /api/v1/organizations/current`, and `GET /api/v1/organizations/current/members`

Organization-scoped routes require a valid `x-organization-id` UUID and an active membership. Owner-only organization edits re-check the role within the same transaction that writes the change and audit event. `PUT /api/v1/organizations/current/members/:membershipId/access` replaces a member's explicit permission grants and category roles; it is tenant scoped, owner/admin only, transactional, and audited. `POST /api/v1/organizations/current/invitations`, `GET /api/v1/organizations/current/invitations`, and `DELETE /api/v1/organizations/current/invitations/:invitationId` implement the tenant-scoped invitation lifecycle. `POST /api/v1/organizations/invitations/accept` verifies a random single-use token and that it belongs to the authenticated user's email before creating or reactivating membership. The policy primitive is in `src/modules/organizations/access-policy.ts`. Content/publishing routes still need to enforce these policies; destination assignment, revocation, and approval operations are not implemented yet.
