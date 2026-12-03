# 03. Identity, Tenancy, RBAC, and Approvals

**Source references:** Master Backend Prompt §§3, 5–9.

## Tenancy and organization creation

Every account must have an organization. Onboarding creates one from the submitted organization details, or creates a personal organization from the user's name if skipped. The creator is owner and first member. Membership is a separate entity so users can later switch between organizations. All organization-owned records carry tenant ownership or a provable parent relation and are read/written in active-organization context.

## Authorization model

Use reusable policies combining user, active membership, organization, role, category permission, resource state, destination assignment, and subscription entitlement. Roles include owner, general administrator, member, category administrator, and specifically assigned reviewer. Permission categories include viewing/editing/deleting content, submitting/approving/rejecting, immediate/scheduled publish, integration/destination management, members/invitations, subscription, analytics, and audit logs.

An account assignment is unique by organization + member + platform while active; an external destination is unique to one active member by default. Enforce both with database constraints and transactional reassignment, with an audit record. Category administrators may review without destination assignment.

## Verification and sessions

Email verification is required before restricted publish operations, but does not block login or read access to the user's organization, content, dashboard, integrations, and history. Passwords use strong adaptive hashing. OTP/reset credentials are stored hashed, short-lived, attempt-limited, rate-limited, and never logged. Refresh credentials rotate and can be revoked; session management and invalidation are explicit. Resend is the transactional email provider.

OAuth accounts may be created without an email address. Google email is trusted as verified only when Google returns `email_verified: true`; Facebook-provided email remains unverified, and TikTok accounts may have no email. An authenticated user can add or replace an unverified email with `PUT /v1/auth/me/email`; the API sends a verification code, and the account remains unverified until that code is confirmed. An unverified provider email that conflicts with an existing account must not silently link the accounts.

Use the `requireVerifiedEmail` middleware on operations that require verified ownership, including future content publishing and scheduling routes. It is intentionally not a global authentication rule so unverified users can still complete onboarding and access permitted read operations. Content publishing routes are not implemented yet.

## Invitations and revocation

Invitation tokens are random, unique, single-use, and expiring. Invitation state is pending, accepted, expired, or revoked, and includes role/category/destination/reviewer assignments. Revocation immediately deactivates organization membership and access while preserving the personal account and organization data. In a transaction, pause affected jobs, reassign responsibility to the owner or authorized reviewer, audit transfers, and only resume after authorization, approval, subscription, and destination checks pass.

## Approval workflow

Organization settings select whether approval is global, member-specific, category-specific, destination-specific, or bypassed for authorized roles. ANY assigned authorized reviewer may approve. Approval resolution is atomic; later concurrent decisions cannot overwrite it. Rejection returns content to its creator with comments. Material edits invalidate prior approval and require resubmission. Preserve full review history.

## Implemented files and remaining work

Implemented identity files: `src/modules/identity/`, `src/Controllers/auth.controller.ts`, `src/Routes/auth.routes.ts`, `src/Middlewares/authenticate.ts`, and `src/database/prisma.ts`. Implemented organization files: `src/modules/organizations/organization.service.ts`, `src/modules/organizations/access-policy.ts`, `src/Controllers/organization.controller.ts`, `src/Routes/organization.routes.ts`, and `src/Middlewares/organization-context.ts`.

Signup creates a user, personal organization, owner membership, and session. Organization selection is sent as `x-organization-id`; tenant membership is verified server-side. Organization changes and creation write audit events. The owner or an organization admin can replace a member's explicit permission grants and category roles through `PUT /api/v1/organizations/current/members/:membershipId/access`; the operation is tenant scoped, transactional, and audited. The pure `hasPermission` policy grants owners/admins their organization-wide role access, applies explicit grants by category, limits category reviewers to view/approve/reject, and checks that an OWNER role matches the organization's owner user.

This is the initial RBAC foundation. It is not yet wired into content or publishing endpoints; those operations must call the policy before they are introduced. The invitation lifecycle is implemented with random expiring tokens, role assignment, email matching, cancellation, acceptance, and audit records. Phase 3 destination assignment and membership operations are implemented: platform accounts are tenant-owned, assignments are unique per organization/member/platform and per organization/account, replacement is transactional and audited, revocation removes assignments and access grants, and ownership transfer is owner-only and transactional.
