# 01. Product Scope and Requirement Map

**Source references:** Master Backend Prompt Â§Â§1â€“5, 11â€“12, 23â€“25; Paystack Prompt Â§Â§1â€“2, 11â€“12, 23â€“25.

## Product outcome

An organization-based SaaS prepares content once, applies destination-specific variants, obtains the required approval, schedules per-destination work, publishes through supported official APIs, and retains results, usage, and audit history. It has three product categories: Social Publishing; Community & Messaging Distribution; Publishing Platforms.

## Core invariants

- An organization is the tenant and owns its business data. Membership models permit a user to belong to multiple organizations.
- A destination/account connection is owned by the organization; assignment to a member is operational responsibility. A member may hold at most one active destination assignment per platform while one external account is not assigned to multiple members by default.
- The free tier is owner-only and allows one fully successful feed publication per social platform per calendar day across the owner's connected accounts. A successful YouTube publication does not consume the same day's Facebook or Instagram allowance. It excludes community and messaging management and publishing-channel management. Each successful destination consumes only its platform's allowance; retries of that operation do not consume additional allowance. Reservation/finalization must be transaction-safe.
- Paid team bands are 1â€“4, 5â€“10, 11â€“20, 21â€“50, and 51â€“100 active members. The former 1â€“20 price and entitlements are retained across the 1â€“4, 5â€“10, and 11â€“20 bands. Paid plans include unlimited social publishing, supported community/messaging workflows, publishing channels, and organization review/approval workflows.
- X API billing is pay-per-use, not an X subscription. A member connects their own X account; organization billing managers can fund the shared organization X credit wallet for member publishing. Meter each X post at its applicable rate and expose purchase and usage line items.
- Publishing requires server-side checks of organization, active subscription/capacity, member permission, destination assignment, verification, category entitlement, platform capability, and usage/spending limits.
- Publication status must distinguish direct success, scheduled, notification-assisted/manual, unsupported, partial, and failed outcomes. A manual handoff is never called published without authorized confirmation.
- A Paystack browser redirect alone never activates entitlements. Payment verification, amount/currency matching, idempotent fulfillment, and audit history are mandatory.

## Requirement-to-domain mapping

| Prompt scope | Owning domain | Planned code locations |
|---|---|---|
| Signup, login, verification, recovery, sessions | Identity | `src/modules/identity/`, `src/Routes/`, `src/Middlewares/` |
| Organizations, roles, invitations, assignments | Organizations/access | `src/modules/organizations/`, `src/modules/access/` |
| Plan catalog, seats, usage entitlements | Billing/entitlements | `src/modules/billing/`, `src/modules/usage/` |
| Content, formatting, versioning, approvals | Content/workflow | `src/modules/content/`, `src/modules/approvals/` |
| Platform auth/capability and tutorials | Integrations | `src/modules/integrations/`, `src/Services/` |
| Scheduling, retries, per-destination result | Publishing | `src/modules/publishing/`, BullMQ workers |
| Paystack checkout, webhook, renewal and history | Billing | `src/modules/billing/`, `src/Services/paystack/` |
| Notifications, analytics and audit | Supporting domains | `src/modules/notifications/`, `analytics/`, `audit/` |

## Explicit exclusions and limitations

No AI content generation is included initially. Integrations must use documented authorized APIs; no scraping, undocumented endpoint, or API-policy bypass. Platform content types and publishing modes are per-adapter capabilities, not universal promises. X API cost is configuration-driven and records official cost plus a 20% markup; pricing is not hardcoded. WhatsApp Status is not treated as a Cloud API publishing operation.

## Acceptance gates

Before a domain is considered implemented, its milestone must define data ownership and transitions, tenant checks, permission rules, failure/retry behavior, audit events, and automated coverage. External platform support requires capability verification against official documentation and an explicit publishing-mode label.
