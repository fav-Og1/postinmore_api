# 02. System Architecture and Repository Map

**Source references:** Master Backend Prompt §§2, 19–21, 23–24; Paystack Prompt §§1, 17–19, 24.

## Runtime topology

The Fastify TypeScript API and workers run locally as Node processes. Docker Compose runs PostgreSQL, Redis, and SeaweedFS with an S3-compatible API for local development. PostgreSQL is durable system state; Redis/BullMQ handles asynchronous delivery; S3-compatible storage holds media bytes. Resend sends transactional email. Paystack and platform services are external provider boundaries.

```text
Client ── REST /api/v1 + realtime ── Fastify API ── domain use cases
                                         ├── PostgreSQL / Prisma
                                         ├── Redis / BullMQ ── workers
                                         ├── S3-compatible media storage
                                         ├── Resend
                                         ├── Paystack adapter
                                         └── platform adapter registry
```

## Layering

1. Routes define HTTP path, schema, authentication, and rate-limit policy.
2. Controllers translate request/response and call a use case.
3. Domain modules enforce business rules and tenant-aware authorization.
4. Repositories encapsulate Prisma reads/writes; transactional workflows own their transaction boundaries.
5. Adapters encapsulate provider authentication, request correlation, normalized errors, capability reporting, and safe retry policy.
6. Workers receive durable identifiers, reload canonical state, and revalidate all authorization and entitlement conditions immediately before side effects.

## Directory conventions

The initial tree mirrors the provided reference image: `config`, `Controllers`, `database`, `generated`, `Middlewares`, `modules`, `Routes`, `Services`, `types`, `Utils`, plus `app.ts` and `server.ts` beneath `src`; `tests`, `prisma`, root environment/config files, docs, and Compose beside it. Domain implementations are grouped inside lowercase `modules/`; legacy/reference casing in the top-level layer names is retained for the requested shape.

## API and realtime

REST is versioned under `/v1`, with generated OpenAPI documentation. WebSocket or another realtime transport carries organization-authorized publishing and notification updates; the transport is selected during the API foundation milestone. Every resource lookup is organization-scoped. Provider webhook routes are isolated from ordinary user authentication and use provider signature validation.

## Async job principles

Persist a publishing job and idempotency key before enqueueing. Separate one destination delivery from aggregate content state. Use bounded exponential retry with jitter only for transient, retry-safe errors; persist provider IDs and attempt results. Dead-letter exhausted jobs for review. Queue delivery is at-least-once, so database constraints and provider idempotency/reconciliation prevent duplicate side effects where available.

## Dependency policy

The required stack is Node.js 24 LTS, TypeScript, Fastify, PostgreSQL, Prisma, Redis, BullMQ, Resend, object storage, and OpenAPI. Runtime and development packages are pinned to exact versions in `package.json` and `package-lock.json`; Prisma ORM 7.10 is used as the supported stable ORM line. Compose service image tags are pinned. Do not add infrastructure without a concrete requirement.
