# 09. Local Development

**Source references:** Master Backend Prompt §2; Paystack Prompt §20; repository setup.

## Prerequisites

- Node.js 24 LTS with npm
- Docker Desktop with Compose v2
- Git

## Start dependencies

The project targets Node.js 24 LTS (`.nvmrc`). The preinstalled shell used for the initial compile/test pass had Node.js 22.14; it is below the project runtime target. Install Node 24 before running the service locally.

From the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
npm ci
docker compose up -d postgres redis seaweedfs
docker compose ps
npm run db:generate
npm run db:deploy
docker compose up -d media-worker
npm run dev
```

The API runs on the Windows host (default `127.0.0.1:4000`). PostgreSQL is `localhost:5432`, Redis `localhost:6379`, and the SeaweedFS S3 endpoint is `http://localhost:8333`. The media worker runs in its own container and connects to these services over the Compose network. Change ports and local credentials in `.env` if occupied. Persisted data lives in Compose named volumes; `docker compose down` keeps it, while `docker compose down -v` deletes it.

## Runtime configuration

Copy `.env.example` to `.env`, replace development secrets with random local-only values, and use Paystack test keys. Do not commit `.env` or use production keys locally. Create the bucket named by `OBJECT_STORAGE_BUCKET` using AWS CLI against `http://localhost:8333` before exercising media upload. SeaweedFS accepts S3-compatible requests; set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in the shell to the same values as the object-storage entries in `.env`. Resend and platform provider keys are needed to complete verification email flows.

## Current scaffold status

The API foundation and identity endpoints are implemented. The initial migration is generated, but could not be applied on this machine because Docker Hub name resolution failed; start the local dependencies and run `npm run db:migrate`. Publishing workers, integrations, media processing, product domains, and billing remain in later milestones.
