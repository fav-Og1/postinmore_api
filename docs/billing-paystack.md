# Paystack billing

## Plan catalog setup

`GET /v1/billing/plans` reads active prices from `BillingPlan`. Amounts are integer minor units, and the response includes `checkoutAvailable`; provider plan codes are never returned. Seeded plans have no Paystack code until they are explicitly configured.

1. Apply the billing migration to the intended database with `npm run db:deploy`.
2. Remove obsolete plans from the intended Paystack account, then run `npm run billing:create-plans`. The script creates 18 plans (three seat bands, three intervals, and two currencies): ₦25,000 monthly for 1–4 members, ₦50,000 for 5–10, and ₦100,000 for 11–20. Six-month and annual prices include the 5% discount. It writes the completed `TIER:INTERVAL:CURRENCY` map to `.paystack-plan-codes.generated.json`.
3. Set `PAYSTACK_PLAN_CODES_JSON` in the operator's environment from that generated map, for example:

   ```json
   {
     "TEAM_1_4:MONTHLY:NGN": "PLN_example"
   }
   ```

   Do not commit this mapping or payment credentials. The script saves successful codes as it goes, continues after definite rejections such as unsupported USD, and resumes by verifying and skipping saved plans. Unknown request outcomes require reconciliation before retrying.
4. Run `npm run billing:configure-plans`. It fetches each selected plan from Paystack, verifies its code, amount, currency, and interval, and updates only those catalog rows in one database transaction. A mismatch prevents all database updates.

Use matching Paystack test keys and test plans in development. Never configure a live plan with test credentials or vice versa.

Set `PAYSTACK_SECRET_KEY` and `PAYMENT_AUTHORIZATION_ENCRYPTION_KEY` before enabling billing. Paystack signs webhook bodies with the Paystack secret key; no separate webhook-signature secret is used. The encryption key must be Base64 for exactly 32 random bytes; back it up securely because it encrypts saved reusable authorizations and subscription-management tokens.

## Checkout

- `GET /v1/billing/plans` lists plans.
- `GET /v1/billing/overview` returns the subscription, entitlements, and active-member usage for the organization in `X-Organization-ID`.
- `POST /v1/billing/checkout/initialize` accepts `{ "planId": "...", "currency": "NGN", "billingEmail": "..." }`. It creates a durable internal payment reference before contacting Paystack. Repeated calls return the existing checkout URL where safe; unknown provider outcomes stay unresolved and must be checked before another checkout is started.
- After returning from Paystack, the authenticated client verifies the reference with `GET /v1/billing/checkout/{reference}/status` and the same organization header. Browser redirects are acknowledgements only; they do not activate entitlements.
- `GET /v1/billing/history?limit=50` lists recent transactions and invoices.
- `POST /v1/billing/subscription/cancel` stops Paystack renewal and keeps the paid entitlement through `currentPeriodEnd`. Cancellation requires the subscription management token received from a signed subscription webhook.

Payment activation is based on server-side Paystack verification. The verified reference, amount, and currency must match the persisted checkout before the subscription is activated.

Plan changes (immediate prorated upgrades and scheduled downgrades) are not exposed yet. Do not change the Paystack plan for an active subscription manually; the API does not yet synchronize such changes.

## Webhooks and recovery

Configure Paystack to send events to `PAYSTACK_WEBHOOK_URL` (default `/v1/webhooks/paystack`). Both `/v1/webhooks/paystack` and the compatibility path `/api/v1/webhooks/paystack` are registered. The endpoint verifies the raw request body using the legacy `x-paystack-signature` HMAC-SHA512 format and `PAYSTACK_SECRET_KEY`, stores a deduplicated inbox event, then enqueues it for the BullMQ worker. The worker retries processing failures; authorization codes and subscription tokens are encrypted before persistence.

The current implementation handles initial and recurring successful charges, failed renewal invoices, subscription creation, and disable/not-renew events. The lifecycle worker expires non-renewing subscriptions after their paid-through date and ends grace-period access after the configured `BILLING_GRACE_PERIOD_DAYS`.

If checkout initialization has an unknown outcome, retain the reference from `error.details.reference` and check `/checkout/{reference}/status` or reconcile it with Paystack before retrying. Do not create another checkout solely because the client did not receive a response. Failed webhook events remain in the database with a safe error code for operator investigation.

Only the legacy HMAC-SHA512 webhook signature format is implemented. Do not configure a newer `whsec_` signing format unless the verifier is extended and tested for that format.
