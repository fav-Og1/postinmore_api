# 05. Paystack Billing Architecture

**Source references:** Paystack Prompt §§1–5, 8–9, 11–15.

## Billing ownership and configuration

Each `BillingPlan` row stores its seat band in `minMembers` and `maxMembers`. The API exposes those catalog values and uses them for subscription checkout, active seat capacity, and invitation checks.

When upgrading the catalog, existing subscribers from the former 2–20 band are assigned to 1–4, 5–10, or 11–20 according to their current active member count. The replacement catalog rows retain the same prices and entitlements.

An organization owns one effective subscription. Plan catalog records are configurable and versioned: team seat band (1–4, 5–10, 11–20, 21–50, 51–100), interval (monthly, six-month, annual), currency, amount in minor units, Paystack plan code, and entitlement configuration. The former 1–20 price and entitlements carry over to the 1–4, 5–10, and 11–20 bands. Paid tiers enable unlimited social publishing, supported community/messaging workflows, publishing channels, and organization review/approval workflows. Never accept amount or plan entitlement from the browser as authoritative. Capacity includes the owner; downgrades that exceed target capacity remain pending until resolved.

`SOLO_1` is the one-member, monthly NGN plan at ₦10,000. It enables unlimited social publishing and excludes community/messaging and publishing-platform destinations. Its Paystack plan code is configured separately after the plan is created in Paystack; checkout remains unavailable until that verified code is assigned.

X API billing is separate from the organization subscription: X uses pay-per-use credits and has no X API subscription. Each member's connected X account remains tied to that member, while an organization billing manager may buy credits into the shared organization wallet for member use. Meter per-post costs from current official endpoint rates and show the applicable line item, markup, currency conversion, and total before checkout.

The X API price list currently bills `POST /2/tweets` at $0.015 per standard post, $0.200 per post containing a URL, and $0.010 per summoned post. Prices can change; review [X's official pay-per-use pricing documentation](https://docs.x.com/x-api/getting-started/pricing) when updating the rate card.

Paystack executes charges and recurring billing. The local subscription is authoritative for app entitlements; Paystack remains authoritative for provider transaction and subscription execution state. Map provider statuses into explicit local lifecycle states (`FREE`, `PENDING_PAYMENT`, `ACTIVE`, `NON_RENEWING`, `PAST_DUE`, `ATTENTION`, `GRACE_PERIOD`, `EXPIRED`, `CANCELLED`, `INCOMPLETE`).

## Checkout sequence

1. Authenticated billing-authorized member selects a configured plan/interval.
2. Backend validates organization, seat count/capacity, target plan, price version, currency, and active/change-in-progress subscriptions.
3. Backend creates a unique internal payment reference and `INITIALIZING` transaction in PostgreSQL before the external call.
4. Backend initializes Paystack with server-side amount, currency, customer, callback URL, and reference. Store the response safely; do not blindly repeat initialization after timeout.
5. Customer completes Paystack checkout.
6. Callback only reports a reference. Verify using the same original reference; the browser result is not fulfillment proof.
7. Webhook or verification workflow confirms transaction with Paystack, matching reference, amount, currency, and expected organization/plan.
8. In a transaction, record immutable payment/invoice, synchronize subscription, update entitlements, write audit event, and enqueue billing notification.

```mermaid
sequenceDiagram
  participant U as User
  participant A as API
  participant D as PostgreSQL
  participant P as Paystack
  U->>A: initialize checkout (plan ID)
  A->>D: save internal reference + pending transaction
  A->>P: initialize with reference and server price
  P-->>A: checkout URL
  A-->>U: checkout URL
  U->>P: complete payment
  P-->>A: signed webhook
  A->>D: persist/deduplicate event
  A->>P: verify transaction by original reference
  P-->>A: verified amount/currency/status
  A->>D: transactionally record payment + subscription + entitlements
```

## Reusable authorization and recurring setup

After a confirmed successful initial payment, inspect whether the authorization is reusable. Persist only encrypted authorization material and safe display metadata; never full card data, CVV, PIN, or expose authorization code. Create/link recurring subscription only with the correct explicit authorization when supported. Persist provider customer, subscription, and plan identifiers separately from local IDs. If the authorization is non-reusable, prompt for a supported payment method/checkout flow rather than pretending recurring billing is established.

## Local lifecycle and failure policy

Persist current period boundaries, next payment date, renewal choice, cancellation date, amount/currency/interval, provider IDs/status, last sync, and configurable grace period. A failed renewal records the attempt, sets attention/past due as reconciliation indicates, notifies billing admins, and follows configured grace policy. Preserve content, history, and integrations. Restrict paid operations only as the policy specifies after grace expiry. Cancellation must call Paystack's supported action; preserve entitlement until paid-through date for period-end non-renewal.

## Plan changes

Track plan changes as explicit state (`PENDING`, `AWAITING_PAYMENT`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED`). Prevent two unintended active recurring subscriptions. Validate capacity and define proration/effective date before coding. Do not remove members/content silently. Entitlements change only after confirmed payment and provider synchronization.

## Payment and invoice history

Each successful renewal is a new immutable payment and invoice-period record; it updates the existing subscription instead of creating a new organization subscription. Store provider transaction/reference, customer/subscription, amount/currency/status/channel, timestamps, related invoice, and safe response metadata. Use integer minor units or a decimal money type, never floating point.
