# 09. Local Development

The local environment layers `docker-compose.dev.yml` over the production baseline in `docker-compose.yml`. This keeps local services and bind mounts out of the Coolify deployment.

## Prerequisites

- Docker Desktop with Docker Compose v2
- Git

## Start the full local stack

Copy the local-only interpolation template once, then start all dependencies and application processes:

```powershell
Copy-Item compose.env.example .env.compose
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

The API listens at `http://localhost:4000`. PostgreSQL binds to `localhost:5432`, Redis to `localhost:6380` by default, and SeaweedFS S3 to `localhost:8333`. The API and media worker use the internal Compose address `http://seaweedfs:8333`. `storage-init` creates the configured local bucket before the API and media worker start.

The API, publishing worker, billing worker, and media worker run under `tsx watch`; editing TypeScript source restarts the affected process. The local development image includes FFmpeg and FFprobe. The generated Prisma client is held in one shared named volume, separate from the host source mount. After changing the Prisma schema, regenerate the client with:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml exec api npm run db:generate
```

For later starts, run the same Compose command. `--build` is needed after Dockerfile, dependency, or Compose changes; it is not required after ordinary source edits. Stop the stack while preserving PostgreSQL, Redis, and SeaweedFS data with:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml down
```

Do not add `-v` when stopping if you want to keep the named data volumes. The local example credentials and encryption keys are development-only and must not be used in production.

## Storage configuration

The local SeaweedFS config has a bucket-scoped application identity and a separate admin identity used only by `storage-init`. The API uses the application credentials. Keep `OBJECT_STORAGE_AUTO_CREATE_BUCKET=false`; bucket creation is handled by the initializer. `OBJECT_STORAGE_ENDPOINT` must be `http://seaweedfs:8333` inside Compose, while host-run tools can reach the S3 service at `http://localhost:8333`.

## Configuration references

`compose.env.example` contains the required local Compose interpolation variables. `.env.compose` is ignored by Git. `.env.example` is for running the API directly on the host and is not needed by the full Compose development stack.
