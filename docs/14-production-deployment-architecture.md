# 14. Production Deployment and Environment-Aware Compose

## Compose files and services

`docker-compose.yml` is the production baseline used by the existing Coolify Compose resource. `docker-compose.dev.yml` is a local-only override; it adds SeaweedFS, `storage-init`, loopback host ports, bind mounts, and TypeScript watch processes. Coolify should load only `docker-compose.yml`. No Coolify resource rename or recreation is needed.

Both environments use the same PostgreSQL, Redis, API, publishing worker, billing worker, media worker, and Prisma migration service definitions. PostgreSQL and Redis use the existing persistent volumes. Their ports are not published to the host in production. The API exposes container port 4000 for Coolify's proxy; configure the existing API domain to target service `api`, port `4000`. Workers and the migration service use the same application build with their own entrypoints.

The API and all workers wait for healthy PostgreSQL and Redis, and for `db-migrate` to complete. Only the local API and media worker wait for `storage-init`; the external Contabo bucket is provisioned before production deployment. Publishing and billing workers have no storage service dependency.

## Local development

```powershell
Copy-Item compose.env.example .env.compose
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

The stack starts PostgreSQL, Redis, SeaweedFS, bucket initialization, API, and all three workers. TypeScript edits restart the relevant process. To stop without removing persistent data:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml down
```

Local host ports are loopback-only and configurable with `POSTGRES_PORT`, `REDIS_PORT`, `OBJECT_STORAGE_PORT`, and `API_PORT`. Keep `.env.compose` local; the example passwords and encryption keys are placeholders for development only.

## Production deployment through Coolify

Keep the existing Coolify resource and its saved environment variables. Set its Compose file to `docker-compose.yml` only, keep the current Git source/branch and resource identity, and redeploy through Coolify. The deployment builds the API image and runs `npm run db:deploy` before the API and workers start. Do not deploy the development override.

Coolify's proxy should route the public API domain to `api:4000` on the Compose network. PostgreSQL, Redis, and object storage have no Compose host port mappings. The API's `expose: 4000` is an internal container port declaration, not a public host binding. Set the Coolify domain's internal port to 4000; Coolify documents Compose domain routing by service and internal port in its [Compose deployment guide](https://coolify.io/docs/applications/choose-deployment-method).

The existing database and Redis volume names remain `postinmore_postgres_data` and `postinmore_redis_data` under this Compose project name. Redeploying does not remove or recreate them. Do not run `down -v` or remove these volumes during deployment.

## Environment variables

Keep existing Coolify variable names. No new application variable names are introduced by this Compose change.

### Required in the production Compose environment

- `DATABASE_URL` must point to the Compose PostgreSQL service and match `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`.
- `POSTGRES_PASSWORD` and `REDIS_PASSWORD` configure the database and Redis containers. `REDIS_URL` must use the same Redis password and the Compose hostname `redis`. Preserve the current PostgreSQL password for the existing volume; changing the Compose environment alone does not rotate a password inside an initialized PostgreSQL data directory.
- `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, `OBJECT_STORAGE_FORCE_PATH_STYLE`, and `OBJECT_STORAGE_AUTO_CREATE_BUCKET`.
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HASHING_SECRET`, and `COOKIE_SECRET`.
- `PLATFORM_CREDENTIAL_ENCRYPTION_KEY` and `PAYMENT_AUTHORIZATION_ENCRYPTION_KEY`. Preserve these values after accounts or payment authorizations have been encrypted; changing them makes existing stored credentials unreadable.

Compose now fails early when a required database, Redis, storage, or encryption value is missing. Existing Coolify secrets are not overwritten by Compose defaults.

### Contabo Object Storage

Set the endpoint to the HTTPS endpoint for the region where the bucket exists:

| Contabo storage region | `OBJECT_STORAGE_ENDPOINT` |
|---|---|
| EU | `https://eu2.contabostorage.com` |
| US Central | `https://usc1.contabostorage.com` |
| Singapore | `https://sin1.contabostorage.com` |

Use `OBJECT_STORAGE_REGION=default` for Contabo's S3 signing region, `OBJECT_STORAGE_FORCE_PATH_STYLE=true`, and `OBJECT_STORAGE_AUTO_CREATE_BUCKET=false`. Contabo's [Mastodon integration settings](https://help.contabo.com/en/support/solutions/articles/103000305678-can-i-use-mastodon-with-contabo-s-object-storage-) use `default` as the S3 region, and its compatibility guide specifies path-style bucket requests. Create the bucket in Contabo before deployment and grant the configured S3 credentials the required object and multipart permissions. [Contabo Object Storage documentation](https://docs.contabo.com/docs/storage/object-storage/) lists bucket/object operations, multipart uploads, metadata, and standard S3 presigned URLs as supported; it also cautions that the S3 API does not have complete AWS parity.

The current `S3StorageProvider` uses AWS SDK v3 with the configured endpoint, region, static credentials, path-style addressing, and `WHEN_REQUIRED` request checksums. It uses presigned PUT/GET URLs, multipart create/part/complete/abort operations, HEAD/GET, object PUT, and multi-object deletion. This matches the documented feature set, but no live Contabo credentials or bucket were available here to verify signed requests end to end. Before launch, test single upload, multipart upload, media processing/readback, signed download, and deletion against the actual bucket.

Browser uploads go directly to the object storage endpoint using presigned URLs. Configure bucket CORS in Contabo for the real frontend origin, including the upload method (`PUT`), any browser-used read methods, `Content-Type` and required `x-amz-*` request headers, and exposing `ETag` for multipart uploads. This is separate from API `CORS_ORIGINS`.

The API signs media URLs from the configured endpoint. Ensure those URLs are HTTPS and reachable by browsers and external publishers such as Post For Me. If production data already exists in SeaweedFS or another bucket, copy it to Contabo while preserving object keys before switching `OBJECT_STORAGE_ENDPOINT`; changing the endpoint alone does not migrate objects.

### Optional, feature-specific, derived, and local-only values

| Classification | Variables |
|---|---|
| Application defaults or fixed values | `NODE_ENV` (defaults to production), `APP_NAME`, `HOST`, `PORT`, `LOG_LEVEL`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, media size/quota/retention/concurrency settings, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`, password/OTP settings, `BILLING_DEFAULT_CURRENCY`, `BILLING_GRACE_PERIOD_DAYS`, and `X_API_USD_NGN_RATE`. `HOST`, `PORT`, FFmpeg paths, FFprobe path, and media temp path are set by Compose. |
| Public URL and cookie settings | `API_BASE_URL`, `APP_BASE_URL`, and `CORS_ORIGINS` have production-domain defaults; set them to the actual frontend/API origins. OAuth callback URLs and Paystack callback/webhook URLs derive from `API_BASE_URL` unless their existing explicit override variables are set. `COOKIE_SECURE`, `COOKIE_SAME_SITE`, and `COOKIE_DOMAIN` control browser cookie behavior. |
| Optional when the corresponding feature is enabled | `RESEND_API_KEY`, `EMAIL_FROM`; `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_BASE_URL`; Google/Facebook/TikTok/LinkedIn/X OAuth client credentials; and `POST_FOR_ME_API_KEY`, `POST_FOR_ME_API_BASE_URL`, `POST_FOR_ME_WEBHOOK_SECRET`. Supply the matching callback URLs and register webhook URLs with each provider. An unset credential leaves that integration unavailable; these are not needed for Compose interpolation. |
| Optional operational/build values | `POSTGRES_USER` and `POSTGRES_DB` default to `postgres` and `digital_saturation`; `IMAGE_TAG` defaults to `local`; `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` are build arguments. Keep the database URL consistent if changing the database name or user. |
| Local development only | `POSTGRES_PORT`, `REDIS_PORT`, `OBJECT_STORAGE_PORT`, `API_PORT`, `SEAWEEDFS_ADMIN_ACCESS_KEY`, and `SEAWEEDFS_ADMIN_SECRET_KEY`. AWS CLI variables (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`) are set only inside the local `storage-init` container. None are used by the production stack. |
| Legacy aliases or one-off scripts | `AUTH_SECRET`, `AUTH_OTP_SECRET`, `JWT_PRIVATE_KEY`, `JWT_REFRESH_PRIVATE_KEY`, and `REDIS_URI` are compatibility aliases; use canonical names. `PAYSTACK_PLAN_CODES_JSON` is used by a plan configuration script. `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_INITIAL_PASSWORD`, and `PLATFORM_ADMIN_PROMOTE_EXISTING` are for a controlled one-time admin seed task, not routine API service configuration. |

No current production Coolify variable needs to be renamed or removed. The production Compose file no longer references `SEAWEEDFS_ADMIN_ACCESS_KEY`, `SEAWEEDFS_ADMIN_SECRET_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, or the local port variables. They are safe to remove from the Coolify resource if they were added only for the old SeaweedFS Compose services. Local templates still use the SeaweedFS admin values.

## Validation and remaining setup

Validate the local merged configuration with:

```powershell
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml config --quiet
```

Validate the production file structure with the same command but without `docker-compose.dev.yml` and using Coolify's saved environment in its normal redeploy. Compose validation does not contact PostgreSQL, Redis, Contabo, or provider APIs. There are no existing automated tests for `S3StorageProvider`; a live storage smoke test remains necessary after provisioning the Contabo bucket, credentials, and CORS rules.

Do not deploy to Contabo until the production storage variables are set in the existing Coolify resource, the Contabo bucket and CORS configuration are ready, API routing to port 4000 is configured, and any existing media has been migrated if necessary.
