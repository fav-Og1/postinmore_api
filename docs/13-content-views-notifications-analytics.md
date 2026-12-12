# Content views, notifications, and analytics API

All routes are mounted under `/api/v1` and `/v1`. Organization-scoped REST calls require authentication and `x-organization-id`.

## Content views

`GET /content?view=library|calendar|approvals|scheduled|publishing-history&cursor=<uuid>&limit=25&status=DRAFT&from=2026-12-01&to=2026-12-31&timeZone=America/Los_Angeles`

- `view` defaults to `library`.
- `calendar` requires inclusive `from` and `to` dates; range is limited to 367 days. `scheduled`, `approvals`, and `publishing-history` accept the same optional range.
- Date boundaries are interpreted in `timeZone` (defaults to `UTC`). Approval dates use submission time; history uses publish/completion time; scheduled/calendar views use scheduled time.
- Cursor pagination remains available through `nextCursor` at the response top level. Response also includes `total`, `page`, and organization-wide status summary counts.
- Items include destinations, media, publishing jobs, and the latest approval summary.

Example response shape:

```json
{
  "view": "approvals",
  "items": [],
  "nextCursor": null,
  "total": 0,
  "page": { "limit": 25, "total": 0, "nextCursor": null },
  "summary": {
    "totalContent": 0,
    "drafts": 0,
    "pendingApproval": 0,
    "scheduled": 0,
    "published": 0,
    "failed": 0,
    "needsAttention": 0
  }
}
```

## Notifications

- `GET /notifications?cursor=<uuid>&limit=25` returns `{ items, unreadCount, total, nextCursor }` for the authenticated user in the selected organization.
- `POST /notifications/{notificationId}/read` marks one notification read.
- `POST /notifications/read-all` returns `{ updatedCount }`.
- `GET /notifications/settings` returns the user's organization-specific settings.
- `PUT /notifications/settings` replaces them:

```json
{
  "contentScheduled": true,
  "approvalNeeded": true,
  "approvalDecisions": true,
  "publishSuccess": false,
  "publishFailure": true
}
```

- `GET /notifications/ws?organizationId=<uuid>` is the authenticated WebSocket stream. Use `wss://<api-host>/v1/notifications/ws?organizationId=<uuid>` (or `/api/v1`). Browser WebSocket APIs cannot set an `Authorization` header, so this endpoint authenticates with the `access_token` cookie automatically attached for the API host. `withCredentials` is not a WebSocket constructor option. For a cross-site frontend, configure the login cookie as `SameSite=None; Secure`, and allow the exact frontend origin in `CORS_ORIGINS`; reconnect with backoff after close. The server sends `connected` then notification and organization state events. Notifications are persisted and remain available through REST if the socket is disconnected.

Notification types include `CONTENT_SCHEDULED`, `CONTENT_NEEDS_APPROVAL`, `APPROVAL_DECIDED`, `PUBLISH_SUCCEEDED`, `PUBLISH_FAILED`, and `PUBLISH_REQUIRES_ACTION`.

## Dashboard list pagination

`GET /dashboard/overview` retains the summary, momentum, and workspace health fields. The two embedded lists have independent cursors and limits:

- `upcomingCursor` / `upcomingLimit` page `upcomingToday` by scheduled job ID (default limit 8).
- `activityCursor` / `activityLimit` page `recentActivity` by audit event ID (default limit 8).
- Both limits accept 1–100. The response includes `pagination.upcomingToday` and `pagination.recentActivity`, each with `{ limit, total, nextCursor }`.

The existing list arrays remain arrays, so clients can adopt pagination metadata without changing how they render the first page.

## Organization member pagination

`GET /organizations/current/members?cursor=<membership-uuid>&limit=25` returns `{ members, total, nextCursor }`. Members are ordered by role, join time, then ID. `limit` accepts 1–100 and defaults to 25.

## Analytics

`GET /analytics?from=2026-12-01&to=2026-12-31&timeZone=America/Los_Angeles&groupBy=day&platformAccountId=<uuid>`

Dates are inclusive in the requested timezone; range is limited to about one year. Returns publishing totals and success rate, publishing counts by status and platform, a publishing trend, approval counts, and the ten content items with the most published destinations in the period. Requires `VIEW_ANALYTICS` permission.

The API reports only signals stored by this backend: publishing outcomes, schedules, and approval decisions. Reach, impressions, clicks, engagement, and follower growth are not currently collected.
