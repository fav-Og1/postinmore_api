# Postinmore API

Backend workspace for Postinmore, a multi-tenant content publishing and distribution platform with organization subscriptions and Paystack billing.

## Current stage

The architecture, TypeScript/Fastify API foundation, PostgreSQL/Prisma tenant schema, identity/session endpoints, organization administration, category-aware RBAC, invitations, ownership transfer, membership revocation, destination assignments, subscription/usage foundation, and Paystack checkout initialization are in place. Content workflows, integration authentication, publishing, billing verification/webhooks, and Paystack lifecycle synchronization remain queued in the numbered milestones. See [ARCHITECTURE.md](ARCHITECTURE.md) and the [docs index](docs/README.md).

## Local prerequisites

- Node.js 24 LTS and npm
- Docker Compose
- A copy of `.env.example` named `.env` with local values

## Start local dependencies

```powershell
Copy-Item .env.example .env
npm ci
docker compose up -d postgres redis seaweedfs
npm run db:generate
npm run db:deploy
docker compose up -d media-worker
npm run dev
```

The API runs locally on Windows, outside Docker. PostgreSQL, Redis, SeaweedFS (S3-compatible media storage), and the dedicated media worker run in Docker. The API and media worker share the `media-processing` BullMQ queue. See [docs/09-local-development.md](docs/09-local-development.md) for ports, setup, and environment variables.

Build and inspect the media worker image:

```powershell
docker compose build media-worker
docker compose exec media-worker ffmpeg -version
docker compose exec media-worker ffprobe -version
```

## Repository map

```text
src/
  config/       Environment parsing and application configuration
  Controllers/  Thin HTTP request handlers
  database/     Prisma client and database access
  generated/    Generated artifacts; do not edit by hand
  Middlewares/  Authentication, tenant context, validation, rate limiting, and error handling
  modules/      Business domains and use cases
  Routes/       Versioned route registration
  Services/     Cross-domain and provider services
  types/        Shared TypeScript types
  Utils/        Small shared utilities
  app.ts        Fastify application composition
  server.ts     Local process entry point
prisma/         Prisma schema and migrations
tests/          Unit and API tests
docs/           Numbered architecture and implementation documentation
```

## Architecture documentation

Start with [ARCHITECTURE.md](ARCHITECTURE.md), then use [docs/README.md](docs/README.md) as the numbered table of contents. The docs cite requirement section numbers from both supplied prompts (for example, `Master Prompt 5–10` and `Paystack Prompt 7–12`).
