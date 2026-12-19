# Documentation Index

Each numbered file has a stable position in the implementation reading order. References use the section numbers from the supplied source prompts: **Master Backend Prompt** and **Paystack Prompt**. When adding a document, assign the next number and update this index and the root `ARCHITECTURE.md` links where relevant.

| No. | Document | Coverage and source sections |
|---|---|---|
| 01 | [Product scope and requirement map](01-product-scope-and-requirement-map.md) | Master 1–5, 11–12, 23–25; Paystack 1–2, 11–12, 23–25 |
| 02 | [System architecture and repository map](02-system-architecture-and-repository-map.md) | Master 2, 19–21, 23–24; Paystack 1, 17–19, 24 |
| 03 | [Identity, tenancy, RBAC, and approvals](03-identity-tenancy-and-approvals.md) | Master 3, 5–9 |
| 04 | [Content, integrations, and publishing](04-content-integrations-and-publishing.md) | Master 10–16, 20 |
| 05 | [Paystack billing architecture](05-paystack-billing-architecture.md) | Paystack 1–5, 8–9, 11–15 |
| 06 | [Payment events, security, and recovery](06-payment-events-security-and-recovery.md) | Paystack 6–7, 10, 16, 20–22, 25 |
| 07 | [Data model and API boundaries](07-data-model-and-api-boundaries.md) | Master 19–21; Paystack 17–19 |
| 08 | [Security, operations, and configuration](08-security-operations-and-configuration.md) | Master 6–9, 13, 15, 18–22; Paystack 7, 16, 20–22 |
| 09 | [Local development](09-local-development.md) | Master 2, 19; Paystack 20; repository and Compose setup |
| 10 | [Implementation plan and open decisions](10-implementation-plan.md) | Master 23–24; Paystack 23–24 |

## Source files and planned code map

- `src/app.ts`, `src/server.ts`: HTTP application and process startup.
- `src/config/`: validated runtime configuration; `.env.example` enumerates local and integration keys.
- `src/modules/`: domain use cases organized by bounded domain, including identity, billing, organization administration, content, media, approvals, provider publishing, and notifications.
- `src/Controllers/`, `src/Routes/`, `src/Middlewares/`: HTTP boundary, versioned routing, and reusable request policies for identity, organizations, content, media, publishing, and integrations.
- `src/Services/`: cross-domain infrastructure services and typed provider clients.
- `src/database/`, `prisma/`: database client, schema, migrations, and transaction helpers.
- `src/types/`, `src/Utils/`: shared contracts and small utilities.
- `src/generated/`: generated artifacts only.
- `tests/`: unit, integration, concurrency, and provider contract suites.
- `docker-compose.yml`: production Coolify stack with API, workers, PostgreSQL, Redis, and migrations.
- `docker-compose.dev.yml`: local SeaweedFS, storage initialization, local ports, and watched development processes.

## Numbering rule

The `NN-` prefix is the documentation order. The title and source section references inside each document make the related work discoverable. New documents take the next unused number; update this index rather than renumbering existing files, so references remain stable.

| 11 | [Content engine foundation](11-content-engine-foundation.md) | Master 6-18, 20-24 |
| 12 | [Content engine frontend contract](12-content-engine-frontend-contract.md) | Frontend contract for content, connections, scheduling, and publishing |
| 13 | [Post for Me integration](13-post-for-me-integration.md) | Facebook and Instagram OAuth, publishing, reconciliation, and membership UI context |
| 14 | [Production deployment and environment-aware Compose](14-production-deployment-architecture.md) | Production Coolify topology, local override, Contabo S3 configuration, environment classification, and deployment validation |
