# Dashboard and analytics frontend contract

All routes require authentication and the `x-organization-id` header. The selected organization supplies the timezone and data boundary; dashboard and personal analytics summarize the signed-in member's own work inside that organization.

## Personal dashboard

`GET /v1/dashboard/overview`

Optional query parameters: `date` (`YYYY-MM-DD`), `timeZone` (IANA timezone), `upcomingCursor`, `upcomingLimit` (1–100, default 8), `activityCursor`, and `activityLimit` (1–100, default 8).

The response retains its existing dashboard shape: `generatedAt`, `organization`, `greeting`, `period`, `summary`, `publishingMomentum`, `upcomingToday`, `recentActivity`, `pagination`, and `viewer`. The personal scope is identified by `viewer.scope: "PERSONAL"` and `viewer.userId`.

- `summary.published`, `summary.scheduled`, `summary.successRate`, and `summary.successRateSampleSize` describe the member's own publishing jobs. `summary.pendingApproval` counts approval requests the member submitted that remain pending.
- `publishingMomentum` is the member's published-job count per day for the 14 dates ending at `organization.date`.
- `upcomingToday` lists the member's pending or scheduled jobs for the selected date. Its cursor and total are scoped to the member.
- `recentActivity` lists audit events performed by the member. Its cursor and total are scoped to the member.
- `organization.name`, `organization.timeZone`, and `organization.date` identify the selected workspace and date context; they are not organization performance totals.
- `workspaceHealth` is no longer returned by this personal endpoint. Organization member counts, storage use, and plan health are not personal progress metrics.
- The dashboard requires active organization membership; it does not require `VIEW_CONTENT` because all work metrics and activity are scoped to the signed-in member.

Example response (counts and identifiers abbreviated):

```json
{
  "generatedAt": "2026-12-07T20:00:00.000Z",
  "organization": { "name": "Acme", "timeZone": "America/Los_Angeles", "date": "2026-12-07" },
  "greeting": { "displayName": "Avery" },
  "period": { "from": "2026-11-08", "through": "2026-12-07", "days": 30 },
  "summary": { "published": 12, "scheduled": 2, "pendingApproval": 1, "successRate": 92.3, "successRateSampleSize": 13 },
  "publishingMomentum": [{ "date": "2026-11-24", "count": 1 }],
  "upcomingToday": [],
  "recentActivity": [],
  "pagination": {
    "upcomingToday": { "limit": 8, "total": 0, "nextCursor": null },
    "recentActivity": { "limit": 8, "total": 0, "nextCursor": null }
  },
  "viewer": { "userId": "<user-uuid>", "scope": "PERSONAL" }
}
```

## Personal and organization analytics

`GET /v1/analytics`

Required query parameters: `from` and `to` (`YYYY-MM-DD`). Optional: `timeZone` (IANA timezone, default `UTC`), `groupBy` (`day`, `week`, or `month`, default `day`), and `platformAccountId` (UUID). Maximum date span is 368 days.

Every active member receives a `personal` analytics object with the same fields described below, scoped to their own publishing jobs and submitted approvals. The response also includes `organization`, which contains organization-wide results only when the member has `VIEW_ANALYTICS` in the `GLOBAL` category. Members without that grant receive `organization: null` and should hide the organization report UI. Owners and administrators should use the `organization` object when present.

```json
{
  "personal": {
    "period": { "from": "2026-11-01", "through": "2026-12-07", "timeZone": "America/Los_Angeles", "groupBy": "day" },
    "summary": { "published": 12, "failed": 1, "scheduled": 2, "inProgress": 0, "successRate": 92.3, "completedSampleSize": 13 },
    "publishingByStatus": { "PUBLISHED": 12, "FAILED": 1, "SCHEDULED": 2 },
    "publishingByPlatform": [],
    "publishingTrend": [],
    "approvals": { "submitted": 3, "approved": 2, "rejected": 0, "pendingInPeriod": 1, "pendingNow": 1 },
    "topContent": [],
    "dataAvailable": ["publishing outcomes", "publishing schedules", "approval decisions"],
    "dataNotAvailable": ["impressions", "reach", "engagement", "clicks", "follower growth"]
  },
  "organization": null,
  "permissions": { "canViewOrganizationAnalytics": false }
}
```

When permitted, `organization` has the same structure as `personal`, but aggregates all organization jobs and approval requests. Treat `permissions.canViewOrganizationAnalytics` as the UI visibility flag; the server independently enforces membership and permissions on every request.

## Approval queue access

`GET /v1/content?view=approvals&limit=25` accepts active organization members. Members with `APPROVE_CONTENT` in the social category receive the pending review queue. Members without that grant receive only approval requests they submitted themselves, so they can track their own pending work without seeing other members' submissions. Other content views still require `VIEW_CONTENT`.

The response remains the existing content-list shape (`view`, `items`, `nextCursor`, `total`, `page`, `summary`). For a member's own submissions, `items` contains only content with a pending approval submitted by that member; `summary` is limited to that result set. For a reviewer, the list contains the organization's pending items.

## X publishing capabilities

The platform capabilities response reports `X.supportsImages`, `X.supportsVideos`, `X.supportsDirectMediaUpload`, and `X.supportsPostPermalink` as `true`. X OAuth connections must grant `tweet.write`, `users.read`, and `media.write`. Supported posts contain text only, up to four supported images, or one video. Unsupported formats and combinations return a publishing error with an `X_*` error code.

Frontend should continue submitting media through the existing content/media and publishing-job APIs; no new upload route is introduced. X media upload is performed by the publishing worker after scheduling. A successful publish response contains the X post URL. If X reports that video processing is still pending after finalization, the job is moved to `REQUIRES_MANUAL_ACTION` with an `X_MEDIA_PROCESSING_PENDING` error for the user to review before retrying.

## Facebook and Instagram connections and publishing

Native Meta OAuth, token discovery, manual token submission, and Instagram tester onboarding have been removed. Facebook and Instagram use Outstand Managed Keys only. See [the Outstand frontend contract](outstand-meta-frontend-contract.md) for exact endpoint paths, request and response shapes, callback redirect states, account assignment, content creation, scheduling, and publishing result polling.
