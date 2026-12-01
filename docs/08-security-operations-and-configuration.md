# 08. Security, Operations, and Configuration

**Source references:** Master Backend Prompt §§6–9, 13, 15, 18–22; Paystack Prompt §§7, 16, 20–22.

## Security controls

- Validate configuration at startup and fail clearly if a required secret is absent or weak in a non-local environment.
- Hash passwords, OTPs, invitation/reset tokens; enforce TTL, attempt limits, resend cooldown, and rate limits.
- Rotate/revoke refresh sessions; avoid token and secret logging.
- Encrypt third-party access credentials and reusable Paystack authorization at rest using keys supplied outside PostgreSQL.
- Validate schemas and content/media limits at API boundaries; use secure CORS, headers, request size limits, and per-route rate limiting.
- Scope every organization query by membership and active org; test cross-tenant reads/writes explicitly.
- Preserve raw webhook bytes only as needed for signature verification; redact stored/logged sensitive payload fields.
- Verify provider signatures and transactions independently; never trust a redirect for fulfillment.

## Reliability and observability

Use structured logs with request/trace IDs and provider correlation IDs. Metrics cover HTTP health, queue lag/retries, webhook intake/processing, publishing outcome, integration health, payment reconciliation, and external API usage. Liveness/readiness distinguish process from dependency readiness. Workers shut down gracefully and use bounded concurrency. Alert on dead-letter jobs, failed webhook processing, reconciliation mismatch, token expiry, and billing attention state.

## Environment variable catalog

`.env.example` is the single key inventory; copy it to ignored `.env` for local use. Variables are grouped as runtime, database, Redis, object storage/SeaweedFS, auth/cryptographic keys, Resend, Paystack, optional platform OAuth, and operational controls. Optional provider keys may remain empty until their adapter is implemented. Production secrets belong in a managed secret store, not source control. Use Paystack test credentials locally and never mix test/live credentials.

## Local Compose services

`docker-compose.yml` starts PostgreSQL, Redis, and SeaweedFS with persistent named volumes; PostgreSQL and Redis include health checks. The API is intentionally not a Compose service. The local container credentials in the example are development-only placeholders and must be replaced for any shared or exposed environment.

## Operational data handling

Audit records include actor, organization, action, resource, outcome, and timestamp. Billing reconciliation changes are separately attributable. Define retention, backup, restore, and media lifecycle policies before production launch. Do not purge tenant content when billing fails; preserve data and integrations according to product retention policy.
