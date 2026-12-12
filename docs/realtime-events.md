# Realtime event contract

Connect to `/v1/notifications/ws?organizationId=<uuid>` with the authenticated app session. The server verifies both the session and active organization membership. One connection can receive notification events and organization scoped state events. Reconnect with exponential backoff and jitter; REST remains authoritative after reconnect or a missed event.

Messages are JSON envelopes: `{ "type": "...", "data": { ... } }`.

| Type | Data | Recovery snapshot |
| --- | --- | --- |
| `media.status.changed` | `assetId`, `status`, `processingStatus` and available media metadata | `GET /v1/assets/:id` |
| `content.status.changed` | `contentId`, aggregate `status` | `GET /v1/content/:id` |
| `publishing.destination.status.changed` | Destination job ID, content/account IDs, status, error fields, external post/link fields, next check time and update time | `GET /v1/content/:id` |
| `approval.status.changed` | `contentId`, `approvalId`, status, version and decision time where available | `GET /v1/content/:id` |
| `notification.created` | Persisted notification record | `GET /v1/notifications` |

Destination events are independent per publishing job, including when one content item targets multiple platforms/accounts. Consumers should merge by job ID and use the content detail endpoint as the authoritative full snapshot. These events currently fan out through Redis Pub/Sub so updates produced on one API/worker instance reach sockets on other instances. Pub/Sub is not durable; use REST recovery on reconnect. For stronger delivery guarantees, persist domain events in an outbox and publish them from a worker.

The deployment must support long lived WebSocket connections and configure reverse proxy idle timeouts and connection limits accordingly. Add heartbeat and bounded reconnect backoff at the client/load-balancer layer; WebSockets reduce repeated polling but do not eliminate connection capacity or recovery requirements.

Provider diagnostics are stored on the publishing job and attempt `providerResponse` records. YouTube errors include the failed operation (`videos.insert` or `videos.list`), HTTP status, Google reason/message, video ID and publishing job ID. A `videos.list` authorization/quota error after YouTube returned a video ID is recorded as a reconciliation/manual-action issue; it does not restart `videos.insert` or label the accepted upload as an upload failure. TikTok status API errors are preserved with the API operation and provider log ID when supplied. Inspect the destination job and its attempts to diagnose a specific incident; API credentials are never included.

TikTok Content Posting status callbacks are received at `POST /v1/webhooks/tiktok`. Configure that HTTPS URL in the TikTok Developer Portal for the same app/client key used by this service. The handler verifies `TikTok-Signature` with `TIKTOK_CLIENT_SECRET`, matches `publish_id` and `user_openid` to the destination, applies `post.publish.complete`, `post.publish.publicly_available`, and `post.publish.failed`, and remains idempotent on duplicate deliveries. The status-fetch API remains enabled as recovery if callbacks are missing. YouTube PubSubHubbub push notifications report channel video uploads and metadata changes, not processing completion; publishing confirmation therefore continues to use `videos.list` and `processingDetails`.

Notification mutations are user and organization scoped: `POST /v1/notifications/:id/read`, `POST /v1/notifications/:id/unread`, `POST /v1/notifications/read-all`, `POST /v1/notifications/unread-all`, `DELETE /v1/notifications/:id`, and `DELETE /v1/notifications`.
