# Postinmore API

Backend workspace for Postinmore, a multi-tenant content publishing and distribution platform with organization subscriptions and Paystack billing.

## Current stage

The architecture, TypeScript/Fastify API foundation, PostgreSQL/Prisma tenant schema, identity/session endpoints, organization administration, category-aware RBAC, invitations, ownership transfer, membership revocation, destination assignments, subscription/usage foundation, and Paystack checkout initialization are in place. Content workflows, integration authentication, publishing, billing verification/webhooks, and Paystack lifecycle synchronization remain queued in the numbered milestones. See [ARCHITECTURE.md](ARCHITECTURE.md) and the [docs index](docs/README.md).

## Local development with Docker Compose

Create a local Compose environment file once:

```powershell
Copy-Item compose.env.example .env.compose
```

Start PostgreSQL, Redis, SeaweedFS, the storage initializer, API, and all three workers with automatic TypeScript reload:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

For later starts, the same command works; `--build` is only needed after Dockerfile or dependency changes. Stop the stack without deleting persistent data with:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml down
```

The base `docker-compose.yml` is the production stack used by Coolify. The development override adds local SeaweedFS and its bucket initializer, binds local-only ports, and runs the application processes in watch mode. See [docs/09-local-development.md](docs/09-local-development.md) for additional setup notes.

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


docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml down