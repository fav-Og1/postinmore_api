# 09. Local Development

**Source references:** Master Backend Prompt §2; Paystack Prompt §20; repository setup.

## Prerequisites

- Node.js 24 LTS with npm
- Docker Desktop with Compose v2
- Git

## Start dependencies

The project targets Node.js 24 LTS (`.nvmrc`). The preinstalled shell used for the initial compile/test pass had Node.js 22.14; it is below the project runtime target. Install Node 24 before running the service locally.

The root Compose stack can run the API, publishing worker, billing worker, media worker, and local dependencies together. Keep its interpolation values separate from `.env`, which is used when the API is run directly on the host:

```powershell
Copy-Item compose.env.example .env.compose
docker compose --env-file .env.compose up -d postgres redis seaweedfs
docker compose --env-file .env.compose up -d --build api publishing-worker billing-worker media-worker
docker compose --env-file .env.compose ps
```

The Compose API is available at `http://localhost:4000`; PostgreSQL and Redis host ports bind to loopback. The example Compose secrets and passwords are development-only. SeaweedFS uses separate bucket-scoped application and admin identities and stores files in the `object_storage_data` volume. The Compose S3 endpoint is internal to Docker; use the host-based API workflow below for browser-to-local media upload testing.

For the host-based API development workflow in PowerShell:

```powershell
Copy-Item .env.example .env
npm ci
docker compose up -d postgres redis seaweedfs
docker compose ps
npm run db:generate
npm run db:deploy
Copy-Item compose.env.example .env.compose
docker compose --env-file .env.compose up -d --build media-worker
npm run dev
```

For the host-based workflow, the API runs on Windows (default `127.0.0.1:4000`). PostgreSQL is `localhost:5432`, Redis `localhost:6379`, and the SeaweedFS S3 endpoint is `http://localhost:8333`. The media worker reads `.env.compose` and connects to those services over the Compose network. Change ports and local credentials in the matching env file if occupied. Persisted data lives in Compose named volumes; `docker compose down` keeps it, while `docker compose down -v` deletes it.

## Runtime configuration

Copy `.env.example` to `.env`, replace development secrets with random local-only values, and use Paystack test keys. Do not commit `.env` or use production keys locally. Create the bucket named by `OBJECT_STORAGE_BUCKET` using AWS CLI against `http://localhost:8333` before exercising media upload. SeaweedFS accepts S3-compatible requests; set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in the shell to the same values as the object-storage entries in `.env`. Resend and platform provider keys are needed to complete verification email flows.

## Current scaffold status

The API, publishing worker, billing workers, and media worker each have Compose process definitions. The full-stack Compose workflow runs Prisma migrations before the API and workers start. The host-based API workflow uses `npm run db:deploy` after starting PostgreSQL.
