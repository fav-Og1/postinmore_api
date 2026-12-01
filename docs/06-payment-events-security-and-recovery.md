# 06. Payment Events, Security, and Recovery

**Source references:** Paystack Prompt §§6–7, 10, 16, 20–22, 25.

## Webhook inbox pattern

The unauthenticated webhook route validates the Paystack signature against the raw request body using the configured secret and constant-time comparison. Reject invalid signatures. Persist a provider event/deduplication key and payload safely before acknowledging accepted work; do not perform lengthy provider calls in the request path. A worker processes the event idempotently, tracks attempt/error state, and tolerates out-of-order delivery. Duplicate events return success after recognizing prior receipt and never repeat fulfillment.

Support at least the prompt's lifecycle events: `charge.success`, `subscription.create`, `invoice.create`, `invoice.payment_failed`, `invoice.update`, `subscription.not_renew`, `subscription.disable`, and `subscription.expiring_cards`. Confirm exact signatures, payloads, and provider semantics against current official Paystack documentation during implementation.

## Event handling rules

- **Successful charge:** verify transaction when applicable; match reference, subscription, amount, currency, and organization; append payment/invoice; synchronize the same subscription and period; notify billing admin.
- **Invoice created:** record expected invoice only. Do not mark paid or extend access.
- **Payment failed:** record failure, sync provider state, notify, and apply configured grace behavior; do not invent a retry schedule.
- **Invoice updated:** reconcile final status and transaction, preventing duplicate renewal fulfillment.
- **Not renewing/disabled:** sync renewal/cancellation state; retain access through paid-through date and remove paid entitlements only when due and no replacement exists.
- **Expiring card:** notify billing admin with supported update link; expose no secret authorization data.

## Reconciliation

Use the original internal reference to verify unresolved initialization/callback/webhook cases. A timeout is ambiguous, not proof of failure. Never create a second charge attempt to resolve uncertainty. Periodically reconcile unresolved transactions and active subscriptions against Paystack, detect inconsistent states, safely repair under an auditable transaction, and preserve provider response evidence with sensitive data redacted.

## Idempotency and ordering

Unique constraints protect internal reference, provider event key, provider transaction, and applicable provider subscription associations. Fulfillment and entitlement updates are atomic. Store transition history; reject invalid backward transitions unless a documented reconciliation action supports them. Webhook processing must be safe under duplicate delivery, worker retries, and concurrent verification.

## Secrets and financial integrity

Keep secret/public/webhook keys separated by environment. Encrypt reusable authorizations at rest with a key outside the database. Never log secrets, raw tokens, authorization codes, full request headers, or card data. Validate the server-selected plan price, amount, and currency against the verified provider transaction. Do not fulfill from callback parameters or frontend status. Maintain audit history for billing changes and reconciliation corrections.

## Required verification coverage

Tests should mock Paystack and cover checkout creation/failure/timeout/duplicates; success, failure, pending, wrong reference/amount/currency, unknown reference, and duplicate verification; valid/invalid signatures, malformed payload, duplicate/delayed/out-of-order webhooks, database failures and worker retries; initial/renewal/failed/cancelled recurring states; capacity, grace, plan changes, and concurrency. Never require a real charge in automated tests.
