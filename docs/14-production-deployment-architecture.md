# Production deployment and architecture assessment

**Repository reviewed:** `postinmore-api`, branch `main` (`origin/main` at inspection). This document also records the Compose deployment changes: one Coolify Compose resource now defines the API, publishing worker, billing workers, media worker, PostgreSQL, Redis, and SeaweedFS. No production server, database, DNS, or provider account was accessed.

## Executive summary

The repository contains a TypeScript API using Node.js 24, Fastify 5, Prisma 7, PostgreSQL, Redis, BullMQ, and an S3-compatible media adapter. `src/server.ts` starts the HTTP API; dedicated entry points start publishing and billing workers; `src/workers/media.worker.ts` starts the media worker. Facebook and Instagram connections/publishing use PostForMe; other implemented adapters include TikTok, X, LinkedIn, and YouTube.

The intended Coolify topology is reasonable for a first deployment, with these constraints:

1. **Media needs an S3-compatible endpoint, not a raw filesystem path.** The only `StorageProvider` implementation is S3. The Compose stack now runs SeaweedFS with persistent VPS storage, a bucket-scoped app identity, and an HTTPS proxy endpoint for browser uploads and platform delivery. This keeps the application adapter portable to Contabo Object Storage later.
2. **Coolify still needs dashboard configuration.** The repository now includes a Node 24 API Dockerfile and one Compose stack. Configure the API domain to target the `api` service on port 4000 and the public media hostname to target the SeaweedFS S3 service on port 8333. Set all secrets in the Coolify Production environment.
3. **Production API URL can default to Render.** Set `API_BASE_URL=https://apis.postinmore.com` explicitly. The `env.ts` fallback when `NODE_ENV=production` is `https://postinmore-api.onrender.com`; this must not be relied on.
4. **The stated 8 GB RAM / 96 GB disk needs monitoring and backups.** PostgreSQL, Redis, API, media processing, and any local S3 service compete for the same resources. Avoid keeping the only database or media copy on the VPS.

This is an architecture and deployment planning document. The highest priority pre-deployment work is to validate the public media endpoint and SeaweedFS authentication, set production secrets, and rehearse database recovery.

## Verified stack and repository map

| Area | Verified implementation | Production relevance |
|---|---|---|
| Runtime | Node `>=24 <25` (`package.json`, `.nvmrc` contains `24`) | Build and run with Node 24. |
| HTTP | Fastify 5 in `src/app.ts`; startup in `src/server.ts` | API listens on configured host/port; default port 4000. |
| Database | PostgreSQL through Prisma 7 and `@prisma/adapter-pg` (`src/database/prisma.ts`, `prisma7.config.ts`) | `DATABASE_URL`; migrations in `prisma/migrations`. No PostgreSQL extension statements were found in migration SQL. |
| Jobs | BullMQ 6 over ioredis 6 (`src/modules/*/*.queue.ts`) | Redis is required by readiness and queue workers. |
| Media | AWS SDK S3 commands and presigned URLs (`src/modules/media/storage.ts`) | Requires S3-compatible object storage and a reachable HTTPS media URL for PostForMe. |
| Media processing | Separate `src/workers/media.worker.ts`; FFmpeg/FFprobe and Sharp | `Dockerfile.media` is a non-root Node 24 runtime with FFmpeg/FFprobe. |
| Social platforms | PostForMe for Facebook/Instagram; native OAuth/publishing code for TikTok, X, LinkedIn, YouTube | Provider credentials, redirect URLs, platform review/quotas, and content policies apply independently. |
| Billing | Paystack client, webhook route, billing queue/lifecycle in `src/modules/billing` | Webhooks must reach public HTTPS API; set Paystack production keys/callbacks and validate supported currency/merchant configuration with Paystack. |
| Email | Resend client in identity/email code | Needed for OTP and account lifecycle mail. |
| Security middleware | Helmet, CORS allowlist, cookie parser, Fastify rate limit; request log redaction in `src/app.ts` | Configure the real frontend origin and secrets; proxy trust settings should be reviewed when enabling IP-based controls behind Traefik. |
| Tests | Vitest under `tests/` | Existing tests do not establish production readiness or validate external accounts. |

Production-critical files include `src/server.ts`, `src/app.ts`, `src/config/env.ts`, `src/database/*`, `src/modules/*/*.queue.ts`, `src/modules/media/*`, `src/modules/publishing/*`, `src/modules/billing/*`, `prisma/schema.prisma`, migrations, and `Dockerfile.media`. `docker-compose.yml` is a **local development stack**, not a production manifest. `.env.example` is a configuration reference; `.env` is private and is intentionally not reproduced here.

## Runtime architecture

```mermaid
flowchart LR
  Client[Web client] -->|HTTPS REST and WebSocket| Proxy[Coolify proxy / Traefik]
  Provider[Paystack and OAuth callbacks] -->|HTTPS webhooks / callbacks| Proxy
  Proxy -->|apis.postinmore.com| API[API process: Fastify]
  API --> PG[(PostgreSQL)]
  API --> R[(Redis / BullMQ)]
  API --> S3[(Private S3-compatible object storage)]
  API --> Email[Resend]
  API --> Social[Social APIs / PostForMe]
  R --> PW[Publishing worker]
  R --> BW[Billing lifecycle and webhook workers]
  R --> MW[Separate media worker: FFmpeg / FFprobe / Sharp]
  MW --> PG
  MW --> S3
  Backup[Off-host encrypted backups] -.-> PG
  Backup -.-> S3
```

### Process responsibilities and lifecycle

- **API container:** `src/server.ts` creates the Fastify app and listens on `HOST`/`PORT`. It enqueues media, publishing, and billing work and closes its queue and database connections on shutdown.
- **Publishing worker container:** `src/workers/publishing.worker.ts` consumes scheduled publishing jobs and runs the reconciliation scheduler. It closes its BullMQ worker, queue, and Prisma client on shutdown.
- **Billing worker container:** `src/workers/billing.worker.ts` consumes billing webhook events and runs subscription lifecycle reconciliation. It closes both workers, their queues, and Prisma on shutdown.
- **Media worker container:** `src/workers/media.worker.ts` creates the temporary work directory, starts the BullMQ media worker, waits for Redis readiness, and handles SIGINT/SIGTERM by closing the worker, queue, and Prisma connection. Its concurrency is configurable (default 2, max 8). Its temp files require adequate ephemeral space; the checked-in Compose uses a 2 GB tmpfs.
- **PostgreSQL:** durable application records, tenant-scoped data, billing records, media metadata, publishing attempts, and webhook state. Treat database backups and tested restore as required operations.
- **Redis:** BullMQ queue and scheduler state. Queue definitions include retries/backoff; failed jobs are retained in several queues. Redis persistence is enabled in local Compose, but no production Redis configuration is supplied.
- **Object storage:** original media and derived variants; S3 bucket is ensured by application code. Keep the bucket private and credentials scoped to the app. Presigned upload URLs last one hour, part URLs 15 minutes, and access URLs are signed for a caller-provided duration.

All application services share one Compose project, one Coolify Production environment, and one private Compose network. Separate containers let the API, publishing, billing, and media processes restart and scale independently without creating separate Coolify resources. Keep one publishing worker and one billing worker replica initially because they each own recurring BullMQ schedulers.

### HTTP, auth, tenancy, and health

`src/app.ts` registers Helmet, cookie, CORS, rate limit, WebSocket, Swagger, and both `/v1` and `/api/v1` route prefixes. It exposes `/health/live`, `/health/ready`, and `/health/cron`; readiness queries PostgreSQL and pings Redis. Swagger UI is mounted at `/docs`, so decide whether it should be publicly exposed in production or protected/disabled. The API uses JWT access/refresh tokens, cookie configuration, OTP hashing, OAuth state, and credential encryption. Organization membership and permission checks are enforced in middleware and domain services; tenant-owned schema relationships and composite constraints support isolation, but application query scoping remains a security boundary and should be reviewed continuously.

`HOST` should be `0.0.0.0` inside a container. Configure Traefik to route `apis.postinmore.com` to the API's internal port 4000 and terminate TLS. Do not publish PostgreSQL or Redis host ports. Restrict SSH and Coolify administration to trusted addresses and use the provider firewall; only SSH and required public web ports should be reachable from the internet.

## Media lifecycle and storage decision

The media service creates an organization-scoped `MediaAsset` after permission, type/extension, maximum-size, and storage-quota checks. Files up to 16 MiB use a presigned PUT; larger files use S3 multipart upload in 8 MiB parts. The API then verifies uploaded metadata, reads a prefix for signature validation, schedules media processing, and processing generates image/video metadata and derivatives using Sharp/FFmpeg. The worker writes through the same storage provider. The schema tracks provider, bucket, key, upload status, size, metadata, and expiry. Media access is organization-authorized and returns signed access URLs. Unused uploads have a configurable expiry; deletion is queued.

**Important limits:** the current `StorageProvider` contract includes S3-specific operations (presigned URL, multipart ID, object HEAD, signed access URL), and the sole implementation is `S3StorageProvider`. The database creates assets with `storageProvider: "S3"`. A local filesystem cannot be dropped in behind this contract without changing upload transport, multipart handling, access delivery, and persisted provider semantics. PostForMe explicitly rejects non-HTTPS media URLs. Therefore use an S3-compatible private bucket for initial production, or fund the separate local-storage design first. Do not store media only in a container layer or assume a private filesystem path is usable by social providers.

Recommended smallest future abstraction: keep media service operations provider-neutral and define storage operations for create upload session, complete/abort, verify, stream/read, create time-limited HTTPS delivery URL, and delete. Store a provider identifier with each asset and retain migration/copy capability. A local provider would still need an authenticated upload endpoint, durable mounted volume, safe multipart assembly, and a public HTTPS delivery route or relay that does not expose filesystem paths. This is an architecture proposal, not implemented here.

## Database and migration operations

Prisma schema and the ordered SQL history are checked in. Migrations include the initial foundation and successive identity, billing, media, publishing, provider, and subscription changes. The schema uses UUID relations, organization IDs, indexes, and composite unique/foreign-key patterns to constrain cross-tenant references. No special PostgreSQL extension requirement was found in the checked-in migration SQL. Use a supported PostgreSQL version compatible with Prisma's PostgreSQL adapter; local Compose uses PostgreSQL 17.

For a **new empty production database**, create a database/user with least privilege, configure `DATABASE_URL` using the private Docker network and URL-encoded password, build the app (which generates Prisma Client), then run `npm run db:deploy` once as a release step before starting or switching traffic to the new API. Do not run `prisma migrate dev` in production. Never use `db push` to deploy. Keep migration credentials restricted to release/deploy automation where feasible, and take a verified backup before applying changes to an existing populated database. Review each migration for lock duration and destructive data effects before production rollout. The migration history is substantial and has evolved; do a clean-database deployment rehearsal and restore rehearsal before launch.

No production database was inspected, so this document makes no claim about existing data, applied migration status, or upgrade safety against a live instance.

## Coolify deployment layout

Create one Coolify Compose resource from the repository root. The Compose services are:

| Resource | Image/build | Network and persistence |
|---|---|---|
| `api` | `Dockerfile`, Node 24 production runtime | Internal port 4000; route `apis.postinmore.com` through Coolify proxy. |
| `publishing-worker`, `billing-worker` | Same API image, dedicated process entry points | No public routes; use shared Production environment and private network. |
| `media-worker` | `Dockerfile.media` | No public route; 2 GiB tmpfs for processing scratch by default; tune concurrency for VPS RAM. |
| `postgres` | PostgreSQL 17 | Persistent named volume; host port bound to loopback only; off-host encrypted backups. |
| `redis` | Redis 7 | Persistent named volume, password required, host port bound to loopback only. |
| `seaweedfs` | SeaweedFS S3 API | Persistent named volume; S3 port bound to loopback and exposed only through Coolify's HTTPS proxy route if browser uploads are enabled. |
| `storage-init` | AWS CLI one-shot job | Uses a separate SeaweedFS admin identity to create the configured bucket; app containers receive only bucket-scoped credentials. |
| `db-migrate` | API Dockerfile build stage; one-shot migration container | Compose starts it after PostgreSQL is healthy; API and all workers wait for it to complete successfully. |

The Compose file binds PostgreSQL, Redis, and SeaweedFS host ports to `127.0.0.1`; do not change these to `0.0.0.0`. Coolify should route API and media hostnames internally to the Compose service ports. Local defaults are for development only. Set strong production values for database/Redis/storage credentials and the application secrets through Coolify. SeaweedFS receives a generated `s3.json` config from Compose: the app identity is limited to the configured bucket, while `storage-init` uses a separate administrator identity to create it. `compose.env.example` is for local full-stack startup and must never be used for production.

### Image and release procedure

The API Dockerfile uses a Node 24 build stage, generates Prisma Client using `prisma7.config.ts`, compiles TypeScript, and copies production dependencies to a non-root runtime. The Compose API health check calls `/health/ready`. Keep all image builds pinned to the same commit/tag.

Suggested release sequence:

1. Review migrations and take a restorable database backup.
2. Deploy the Coolify Compose resource. Compose starts PostgreSQL, Redis, and SeaweedFS, then runs `db-migrate`; application containers wait for the migration service to finish successfully.
3. Confirm `api`, `publishing-worker`, `billing-worker`, and `media-worker` are running from the same commit with secrets injected by Coolify.
4. Confirm `/health/ready`, logs, queue activity, upload/process/delete flow, OAuth callbacks, and Paystack webhook delivery.
5. Verify external backups and restore process independently of the live VPS.

Do not configure a Docker `HEALTHCHECK` as a replacement for alerts, backups, queue monitoring, or external uptime checks. The current health endpoint verifies database/Redis connectivity but not queue lag, media provider access, OAuth, email, or payment credentials.

### Resource and recovery planning

The VPS estimate (4 vCPU, 8 GB RAM, 96 GB disk) is a reasonable pilot target, not a capacity guarantee. FFmpeg can use substantial memory and CPU; start at media concurrency 1 or 2 and observe peak memory, temp disk, and job duration. PostgreSQL, Redis AOF/persistence, Docker images, logs, and media temp files consume the same disk. Configure log rotation, disk and memory alerts, and a tested retention policy. Use off-host database backups and object storage with its own durability/retention; a VPS snapshot alone is not an adequate independent backup. Record recovery point and recovery time objectives and test restoring to a clean environment.

## Environment configuration

The schema is in `src/config/env.ts`; defaults are summarized below. Actual secret values from `.env` are not included. Production must set URLs and credentials explicitly. `API_BASE_URL` currently falls back to Render when production, so set it to `https://apis.postinmore.com`. Optional provider credentials can be empty while that feature is intentionally disabled, but production secret keys and data-encryption keys must be strong and stable across restarts. Changing encryption keys without a rotation/migration plan can make stored credentials unreadable.

| Variable(s) | Purpose / requiredness | Services | Secret? / production notes |
|---|---|---|---|
| `NODE_ENV`, `APP_NAME`, `HOST`, `PORT`, `LOG_LEVEL` | Runtime mode/name/listen/logging; defaults exist | API, media worker | No secrets. Use `production`, `0.0.0.0`, internal port `4000`, and `info` or stricter. |
| `API_BASE_URL`, `APP_BASE_URL`, `CORS_ORIGINS` | Public API, frontend redirect origin, comma-separated browser origins; schema/defaults exist | API, worker for shared env | No secrets. Set `https://apis.postinmore.com`, actual HTTPS frontend URL(s), and exact origins; no trailing-path assumptions. |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | Fastify request throttle; defaults 100 / 60000 ms | API | No secret. Validate behavior behind proxy and adjust based on measured traffic. |
| `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Application connection and PostgreSQL initialization | API, all workers, migration job; DB service | Connection/password are secrets. Use private service DNS, URL-encode special characters in `DATABASE_URL`, and keep the URL credentials aligned with `POSTGRES_*`. |
| `REDIS_URL`, `REDIS_PASSWORD` (`REDIS_URI` legacy fallback) | Queue connection and Redis server password | API, all workers; Redis service | Secret. Set the password identically in the URL and server variable; use private service networking. |
| `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, `OBJECT_STORAGE_FORCE_PATH_STYLE` | S3-compatible endpoint, bucket, and app credentials | API, publishing worker, media worker | Access/secret keys are secrets. App credentials are bucket-scoped. Set endpoint to the public HTTPS media hostname so signed browser and provider URLs are reachable. |
| `SEAWEEDFS_ADMIN_ACCESS_KEY`, `SEAWEEDFS_ADMIN_SECRET_KEY` | Separate SeaweedFS admin identity used only by the one-shot bucket initializer | SeaweedFS config and `storage-init` | Secrets. Do not reuse app credentials; expose only through Coolify environment secrets. |
| `MEDIA_MAX_FILE_SIZE_BYTES`, `MEDIA_ORGANIZATION_QUOTA_BYTES`, `MEDIA_UNUSED_RETENTION_HOURS` | Upload size/quota/unused asset retention; defaults 512 MiB, 5 GiB, 24 h | API, media worker | No secrets. Align quotas with bucket lifecycle and product policy. |
| `MEDIA_TEMP_DIR`, `MEDIA_WORKER_CONCURRENCY`, `FFMPEG_PATH`, `FFPROBE_PATH` | Worker scratch area, parallelism, binaries | Media worker | No secrets. Dockerfile includes FFmpeg binaries; use `/usr/local/bin/ffmpeg`, `/usr/local/bin/ffprobe`, `/tmp/postinmore-media`; allocate scratch space. |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HASHING_SECRET`, `COOKIE_SECRET` | Signing, refresh hashing, OTP hashing, cookie signing; minimum 32 chars | API; media worker schema requires secrets too | Secrets. Generate independent random values; do not use development defaults. Persist across restarts. |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`, `PASSWORD_RESET_TOKEN_TTL_MINUTES`, `EMAIL_OTP_TTL_MINUTES`, `EMAIL_OTP_RESEND_COOLDOWN_SECONDS`, `EMAIL_OTP_MAX_ATTEMPTS` | Token and OTP lifetimes/limits; defaults exist | API | No secrets. Review product/security policy. |
| `COOKIE_DOMAIN`, `COOKIE_SECURE`, `COOKIE_SAME_SITE` | Browser cookie scope and transport; defaults vary by environment | API | No secrets. HTTPS production; configure parent domain only if frontend/API cookie sharing requires it; current production defaults secure and lax. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Transactional email delivery; credentials optional in schema but required for email flows | API | API key secret; sender must be verified with provider. |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_BASE_URL`, `PAYSTACK_CALLBACK_URL`, `PAYSTACK_WEBHOOK_URL` | Checkout/payment verification/webhook config; URLs have derived defaults | API | Keys are secrets/public identifier as appropriate. Use production account keys and `https://apis.postinmore.com/v1/webhooks/paystack`; confirm real merchant currency support with Paystack. |
| `PAYMENT_AUTHORIZATION_ENCRYPTION_KEY`, `PLATFORM_CREDENTIAL_ENCRYPTION_KEY` | Encrypt reusable billing authorization and social credentials | API | Secrets. Generate separate keys, back them up securely, and plan rotation before changing. |
| `BILLING_DEFAULT_CURRENCY`, `BILLING_GRACE_PERIOD_DAYS`, `X_API_USD_NGN_RATE` | Billing defaults and X-post conversion rate; defaults NGN / 7 / 1394.79 | API | No secrets. Validate pricing, currency availability, and FX update ownership before live billing. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GOOGLE_CHANNEL_OAUTH_REDIRECT_URI` | Google login and YouTube channel OAuth | API | Client secret is secret. Register exact production callback URLs. |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_OAUTH_REDIRECT_URI` | Facebook login OAuth | API | App secret is secret. Facebook/Instagram publishing account linking uses PostForMe separately. |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_OAUTH_REDIRECT_URI`, `TIKTOK_CHANNEL_OAUTH_REDIRECT_URI` | TikTok login/channel OAuth and API access | API | Client secret is secret. Register exact redirects and secure required platform permissions. |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_CHANNEL_OAUTH_REDIRECT_URI` | LinkedIn channel OAuth | API | Client secret is secret. Register exact callback and approved scopes. |
| `X_OAUTH_CLIENT_ID`, `X_OAUTH_CLIENT_SECRET`, `X_CHANNEL_OAUTH_REDIRECT_URI` | X OAuth and publishing | API | Client secret is secret when issued. Configure exact callback, scopes, and API billing/limits. |
| `POST_FOR_ME_API_BASE_URL`, `POST_FOR_ME_API_KEY`, `POST_FOR_ME_CALLBACK_URL`, `POST_FOR_ME_WEBHOOK_URL`, `POST_FOR_ME_WEBHOOK_SECRET` | Facebook/Instagram account linking, publishing, callback/webhook verification | API | API key and webhook secret are secrets. Set production HTTPS callbacks on `apis.postinmore.com`; keep PostForMe as the integration. |
| `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_INITIAL_PASSWORD`, `PLATFORM_ADMIN_PROMOTE_EXISTING` | One-time platform admin seed script only | Manual admin seed task | Password is secret. Do not set routine defaults in API service; use a controlled one-time operation and remove the initial password afterward. |
| `PAYSTACK_PLAN_CODES_JSON`, `PAYSTACK_BASE_URL` | Plan setup/configure scripts only | Manual billing setup task | Plan codes are identifiers, not credentials; run setup deliberately against intended Paystack environment. |

The `.env.example` and local Compose may contain additional local storage variables or legacy aliases. Treat `src/config/env.ts` plus direct `process.env` references in scripts as authoritative, and review changes to them as part of release preparation.

## Security and production blockers

### Critical before public launch

- **Storage architecture:** production media cannot run on local disk with the current provider. Adopt private S3-compatible storage or implement and secure a complete local-upload and HTTPS-delivery provider.
- **Production API image/deployment:** add and review an API image/build flow. The only checked-in Dockerfile is the media worker image.
- **Production URL and secrets:** explicitly set API/frontend URLs and every production secret. Production mode still has a Render URL fallback; development fallback secrets are present in code but are not used when `NODE_ENV=production` unless an environment variable is missing, in which case required schema validation should fail for minimum-length secrets.
- **Backups and recovery:** define off-host, encrypted, access-controlled PostgreSQL backups; monitor completion; rehearse point-in-time or dump restore. Define object retention/backups as well.

### High priority

- **Cookie/CORS deployment:** verify real browser origins, HTTPS cookie behavior, OAuth redirects, and `COOKIE_DOMAIN` for the actual frontend domain. Test credentialed CORS end to end.
- **Proxy/rate-limit behavior:** confirm client IP handling and rate-limit behavior through Traefik; avoid trusting arbitrary forwarded headers.
- **Public API surface:** decide whether `/docs` and duplicate `/api/v1` routes should be externally available. Keep webhook routes public but signature-verified.
- **Operational visibility:** add external uptime monitoring, resource/disk alerts, queue failure/lag visibility, database backup alerts, and retention/log rotation. Current health only checks process, PostgreSQL, and Redis.
- **Database rollout:** rehearse all migrations from an empty PostgreSQL 17 database and from a representative backup. Review locking and destructive operations release by release.
- **Provider readiness:** verify every OAuth callback, app review/permission, webhook subscription, token refresh, provider rate limit, Paystack live key, and supported payment currency before enabling its feature.

### Medium priority / ongoing controls

- Store credentials in Coolify secrets or another secret manager, restrict access, and rotate with explicit plans. Keep `.env` and credentials out of image layers, logs, source control, and support artifacts.
- Enforce least-privilege DB/object-store identities, private-only database/Redis networking, host firewall rules, SSH key access, OS and image patching, and non-root containers. Media Dockerfile runs as `node`; API image should do the same.
- Review public webhook replay/idempotency, provider failure retry rules, queue dead-letter/replay runbooks, and account disconnect behavior. Billing webhook processing is queued and retries; publishing worker has retry/backoff and a 60-second reconciliation scheduler.
- Validate organization authorization on every new route and job. Composite constraints help prevent cross-organization relations but do not replace authorization checks.

No critical vulnerability was proven solely from static inspection, and this is not a penetration test. The listed blockers are deployment and architecture risks verified from the code/configuration.

## Recommended rollout phases

1. **Resolve infrastructure choices:** provision DNS for `apis.postinmore.com` and a public HTTPS media hostname, confirm the frontend origin, provider callback registrations, backup target, and private database/Redis connectivity.
2. **Configure Coolify:** connect the Compose resource to `main`, enter production environment values as secrets, route the API and media hostnames to their internal services, and enable HTTPS.
3. **Rehearse:** deploy to staging with production-shaped secrets and provider test accounts; apply migrations on a clean PostgreSQL instance; run media upload (single and multipart), processing, retrieval, deletion, OAuth, queue retry/reconciliation, and webhook duplicate/replay checks.
4. **Provision production:** review migrations and back up the database, deploy the Compose resource (which runs migrations before app processes), and verify external HTTPS/provider callbacks.
5. **Operate:** monitor request errors, job failures/age, CPU/RAM/disk, PostgreSQL health, Redis persistence, object storage errors, and backup/restore evidence. Scale worker concurrency or split process roles only from observed workload.

## Decisions still needed

- Which hostname will serve the VPS-hosted SeaweedFS S3 API over HTTPS? The current S3 provider needs a browser-reachable endpoint for presigned uploads; `http://seaweedfs:8333` is internal-only and must not be used as the production endpoint.
- What is the production frontend origin, and should authentication cookies be scoped to the apex domain or API host?
- What backup destination and acceptable recovery point/time objectives should be used?
- Which social providers and billing currencies will be enabled on launch? Paystack currency support must be confirmed for the merchant account and transaction type.
- Is Swagger UI intended to be public, access-controlled, or disabled in production?

## Source files

- [Package and scripts](../package.json), [Coolify Compose stack](../docker-compose.yml), [API Dockerfile](../Dockerfile), [media Dockerfile](../Dockerfile.media)
- [API bootstrap](../src/server.ts), [Fastify app](../src/app.ts), [environment schema](../src/config/env.ts), [worker entry points](../src/workers/)
- [Media storage contract and S3 provider](../src/modules/media/storage.ts), [media lifecycle](../src/modules/media/media.service.ts), [media worker](../src/workers/media.worker.ts)
- [Publishing worker](../src/modules/publishing/publishing.queue.ts), [billing workers](../src/modules/billing/billing.queue.ts)
- [Prisma schema](../prisma/schema.prisma), [migration history](../prisma/migrations/)
- [Security and operations notes](08-security-operations-and-configuration.md), [local development guide](09-local-development.md)
