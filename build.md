main backend prompt for post more 
# MASTER BACKEND ENGINEERING PROMPT
## Multi-Platform Content Publishing, Management and Distribution SaaS

You are the lead backend architect and senior backend engineer responsible for designing and implementing a production-ready multi-tenant SaaS platform for content creation, approval, scheduling, publishing and distribution across multiple external platforms.

Your responsibility is to build a secure, extensible, reliable backend that supports individuals, businesses, creators, organizations and marketing teams.

This is not a basic CRUD application. The system must handle external integrations, asynchronous publishing, multiple organizations, team permissions, subscription entitlements, approval workflows, usage tracking, retries, concurrency, auditability and platform-specific API limitations.

Do not start by implementing endpoints or database tables immediately. First understand the complete requirements, produce the architecture and obtain approval for the implementation plan. Then build the system incrementally.

---

# 1. Product Overview

The product provides three major publishing categories:

1. Social Publishing
2. Community & Messaging Distribution
3. Publishing Platforms

Organizations can connect their external accounts, assign destinations to members, prepare content, submit content for approval, schedule publication and monitor publication results.

The system must support multiple external platforms while keeping integrations modular.

The platform must never assume that all external services support the same content formats or publishing operations.

All integrations must use official, authorized APIs and documented authentication methods. Do not use undocumented endpoints, unauthorized scraping, browser automation to bypass API restrictions or unsupported publishing workarounds.

The system must clearly distinguish:

- Direct publishing
- Scheduled direct publishing
- Notification-assisted/manual publishing
- Unsupported operations

Never report a notification-assisted or manual operation as successfully published unless publication is independently confirmed through an authorized mechanism.

# 2. Mandatory Technology Stack

Use the following as the proposed backend baseline:

- Node.js
- TypeScript
- Fastify
- PostgreSQL
- Prisma ORM
- Redis
- BullMQ for durable background jobs
- REST API under `/api/v1`
- OpenAPI/Swagger documentation
- Resend for transactional email delivery
- Object storage for media files
- WebSocket or an appropriate realtime transport for notifications and publishing updates

Use compatible, maintained dependencies. Pin and document versions.

Before implementation, validate the stack and explain any necessary changes. Do not introduce unnecessary infrastructure.

Use environment variables for secrets and configuration. Never hardcode credentials, API tokens, encryption keys or production URLs.

# 3. Organization and Multi-Tenancy

Every registered user must belong to an organization.

During onboarding:

1. Ask the user to register an organization.
2. If the user skips organization creation, automatically create an organization using the user's name.
3. Make the user the organization owner and first member.
4. Allow the organization owner to edit organization information later.

The organization is the tenant and owns:

- Subscription
- Connected integrations
- External account records
- Content
- Media library
- Publishing jobs
- Publishing history
- Memberships
- Invitations
- Approval workflows
- Usage records
- Audit logs
- Organization settings

All organization-owned data must be strictly tenant-scoped.

A user may potentially belong to multiple organizations in the future. Design membership and organization switching without assuming a user has only one organization forever.

Never use a user ID alone as sufficient authorization for accessing organization-owned resources.

Every relevant service and query must verify the active organization membership and permission.

Test tenant isolation explicitly.

# 4. Subscription Plans and Entitlements

The subscription belongs to the organization.

## Free plan

Available only to a single-member organization.

- Owner only.
- One successfully published feed post per organization per calendar day.
- Access to Social Publishing only.
- No Community & Messaging Distribution.
- No Publishing Platforms.
- Backend-enforced usage limits.

The free daily allowance is based on a successful publication, not an attempted request.

For a post sent to multiple destinations, the qualifying success condition is successful publication to all selected destinations. A partially published multi-destination post does not consume the free allowance.

Retries of the same publishing operation must never consume additional allowances.

Implement transaction-safe reservation and finalization so concurrent publishing requests cannot exceed the allowance.

## Paid team plans

An organization with multiple members must have an active paid subscription.

Member bands:

- 2–20 members
- 21–50 members
- 51–100 members

Member count includes the owner.

All paid team plans unlock the three publishing categories, subject to their applicable entitlements and platform restrictions.

Billing cycles:

- Monthly
- Six-month/biannual
- Annual

Do not invent subscription prices. Store plans, billing intervals, prices and entitlements as configurable records.

Enterprise support above 100 members can be designed for future extension but is not required in the initial release.

## Subscription enforcement

Before accepting a publishing operation, validate:

- Organization status
- Active subscription
- Member capacity
- Publishing category entitlement
- User permission
- Destination assignment
- Email verification
- Usage allowance
- Applicable platform capability
- Any configured spending limits

A frontend restriction is not sufficient.

Implement subscription, usage and entitlement services independently of controllers.

# 5. Member Account Assignment

This requirement must be implemented exactly.

An organization may connect multiple external accounts on the same platform.

A member can be assigned:

**One external account per platform, not one external account in total.**

Example:

An organization has three members and connects:

- Three YouTube accounts
- Three Instagram accounts
- Two Facebook Pages
- Three TikTok accounts

The organization can assign each account to a different member.

One member can simultaneously manage:

- One YouTube account
- One Instagram account
- One Facebook Page
- One TikTok account
- One account on each other supported platform.

A member may work across all three publishing categories, subject to permissions and destination assignments.

Rules:

1. Each member can have no more than one active account assignment for a given platform within an organization.
2. The same external account must not be assigned to multiple members by default.
3. Organization owners and authorized administrators can assign, unassign and reassign accounts.
4. Category administrators can review content in their category without necessarily being assigned a publishing destination.
5. A destination must be assigned and authorized before a member can publish to it.
6. Assignment changes must be auditable.
7. Enforce uniqueness transactionally in the database.

Do not confuse a connected external account with the user who authorized it.

The organization owns the integration record and its credentials. A member's assignment represents operational responsibility and permission, not ownership of the external platform account.

# 6. Authentication and User Management

Implement:

- Signup
- Login
- Logout
- Forgot password
- Reset password
- Email verification using OTP
- Resend verification OTP
- Refresh access token
- Current user (`/me`)
- Update profile
- Change password
- Session management
- Organization membership management
- Invitation acceptance

Email delivery must use Resend.

Security requirements:

- Secure password hashing.
- Hashed OTP storage.
- OTP expiration.
- OTP attempt limits.
- Resend cooldown.
- Rate limiting.
- Password reset token expiration.
- Secure refresh token handling.
- Token rotation and revocation.
- Session invalidation.
- Appropriate cookie security if cookie-based authentication is selected.
- Never log passwords, OTPs, raw tokens or sensitive authorization headers.

Email verification gates publishing operations, not all application access.

Unverified users may:

- Log in.
- View their organization.
- View connected account information.
- View content.
- View publishing history and results.
- View the dashboard.
- Complete email verification.

Unverified users cannot:

- Create restricted publishing jobs.
- Submit content for publication.
- Schedule new posts.
- Initiate restricted platform operations.

Enforce these restrictions through middleware and service-level authorization.

# 7. Roles and Permissions

Implement organization-scoped RBAC with granular permissions.

Support:

- Owner
- General administrator
- Regular member
- Category-specific administrator
- Specifically assigned reviewer

Publishing categories:

- Social Publishing
- Community & Messaging Distribution
- Publishing Platforms

Permissions must cover:

- View content
- Create content
- Edit content
- Delete content
- Submit content for approval
- Approve content
- Reject content
- Publish immediately
- Schedule publishing
- Manage destinations
- Connect integrations
- Assign destinations
- Manage members
- Manage invitations
- Manage subscription
- View analytics
- View audit logs

Avoid hardcoding all permissions into individual controllers.

Build reusable authorization policies that consider organization, role, category, resource, destination assignment and subscription entitlements.

# 8. Invitations and Membership Revocation

Members can be invited by email.

Invitation configuration must support:

- Assigned role
- Category permissions
- Destination assignment
- Reviewer permissions

Invitation states:

- Pending
- Accepted
- Expired
- Revoked

Invitation tokens must be unique, secure, single-use and expire.

Support:

- Invite member
- Resend invitation
- Revoke invitation
- Accept invitation
- List pending invitations

When an unauthenticated invitee signs up from an invitation link:

- Allow signup to include the invitation token.
- Validate the token against the stored invitation and confirm that the pending, unexpired invitation belongs to the submitted email address before creating a verified account or session.
- On success, mark the email verified, create the organization membership, accept the invitation, and create the authenticated session atomically.
- Do not create a separate personal organization for this invite-based signup.
- If the token is missing, invalid, expired, already used or belongs to another email, do not auto-verify the email or accept the invitation. Signup without an invitation follows the normal email-verification flow.

## Revocation behaviour

When a member is revoked:

1. Deactivate organization membership immediately.
2. Invalidate their active organization access.
3. Remove their permission to create, approve and publish.
4. Preserve the user's personal account.
5. Preserve organization content and publishing history.
6. Transfer pending publishing jobs to the organization owner.
7. Transfer pending approval responsibilities to an appropriate authorized reviewer or administrator.
8. Preserve destination and integration records.
9. Record the revocation and transfers in the audit log.

The transfer must be atomic and safe.

Pause affected jobs during the transfer. Lock them against execution until their new responsibility is established. Revalidate subscription, destination assignment, content approval and authorization before resuming.

Transferring a job does not transfer ownership of an external account or its credentials.

# 9. Approval Workflow

Team organizations support configurable approval workflows.

Organization settings must allow:

- All content requires approval.
- Only selected members require approval.
- Specific categories require approval.
- Specific destinations require approval.
- Authorized roles or members can publish without approval.

Authorized reviewers may include:

- Owner
- General administrators
- Social Publishing administrator
- Community & Messaging administrator
- Publishing Platforms administrator
- Specifically assigned reviewers

## Approval rule: ANY

The confirmed rule is that any one assigned authorized reviewer can approve a request.

Once one reviewer approves:

- The approval request is resolved.
- The content becomes approved.
- Other reviewers cannot independently change the resolved decision.
- The event is recorded.

Rejection returns content to the creator with comments.

If content is materially edited after approval, invalidate the approval and require resubmission.

Approval state transitions must be atomic. Simultaneous review actions must not produce conflicting results.

Keep a complete review history.

# 10. Content Management

Content must be managed independently from individual publishing jobs.

A content record should support:

- Organization
- Creator
- Original content
- Structured content representation
- Content type
- Media attachments
- Destination selections
- Platform-specific variants
- Approval state
- Scheduled information
- Publication history
- Version history

Do not implement AI content generation in the initial product.

Users prepare their content externally and paste it into the system.

## Content formatting parser

Implement a reusable content normalization and formatting service.

Support Markdown-style formatting, including:

- `**Important announcement**` for bold.
- `*Special announcement*` for italic.
- `#Technology #Business` for hashtags.
- Paragraphs.
- Line breaks.
- Links.
- Mentions where supported.
- Lists where supported.

The parser must produce a structured representation such as an AST or equivalent normalized content model.

Do not blindly send Markdown syntax to external platforms.

Platform adapters must translate the normalized content into the format supported by each API.

Do not treat every `#` symbol as a hashtag.

Handle escaped characters, malformed formatting, unsupported features and platform-specific limitations.

The frontend preview and backend parser must use consistent formatting rules.

Support platform-specific content variants without losing the original content.

# 11. Publishing Categories and Integrations

Create a modular integration architecture.

Every platform adapter must expose its supported capabilities and authentication requirements.

Do not create one large integration service containing all platform-specific logic.

## A. Social Publishing

Initial platforms:

- Facebook
- Instagram
- TikTok
- X (Twitter)
- LinkedIn
- Threads
- Pinterest
- YouTube
- Bluesky
- Mastodon
- Tumblr
- VK
- Odnoklassniki
- WeChat Official Accounts
- Douyin

Potential content formats:

- Text
- Images
- Videos
- Carousels
- Short videos
- Stories/status formats
- Polls
- Links
- Articles where supported

Build a platform capability registry.

Each platform must declare:

- Authentication method
- Supported content types
- Supported media types
- Publishing capabilities
- Scheduling support
- Story/status support
- Media constraints
- Account requirements
- API permissions
- Rate limits
- Publishing mode
- Analytics availability

Do not promise that all platforms support every content type.

## Stories and Status

Users must be able to select feed and status destinations independently.

Examples:

- Instagram Feed
- Instagram Story
- Facebook Feed
- Facebook Story
- WhatsApp Status

WhatsApp Status must not be treated as a supported Cloud API publishing operation. Do not invent an endpoint.

Instagram Stories are available only where account eligibility and official API permissions allow.

Facebook Stories support must be verified for the specific product, account and API permissions.

If direct publishing is unavailable, use notification-assisted/manual publishing only where appropriate and clearly label it.

## X API billing

X API usage is separately tracked.

The product's commercial rule is:

Official provider cost + 20% markup.

Requirements:

- Never hardcode X API pricing.
- Store pricing in a configurable, versioned pricing registry.
- Track billable operations.
- Record provider operation, quantity, official cost, markup, total charge and timestamp.
- Distinguish estimated and actual costs.
- Track usage by organization.
- Provide usage reports.
- Support configurable spending caps and threshold notifications.
- Reconcile actual provider charges where available.
- Avoid duplicate billing on retries and repeated webhook events.

Do not assume every X API request is billable in the same way. Use the current official pricing and billing model.

## B. Community & Messaging Distribution

Initial platforms:

- WhatsApp Business
- Telegram
- Discord
- LINE
- KakaoTalk
- Zalo

Potential content:

- Text
- Images
- Videos
- Documents
- Links
- Rich media
- Announcements
- Polls
- Media groups

Support only documented official capabilities.

WhatsApp Business Cloud API may support approved templates, business messaging, media, interactive messages and webhooks. Do not promise general WhatsApp Status publishing or unrestricted group publishing.

Telegram may support authorized channel publishing, text, media, documents, media groups and polls.

Discord may support authorized channel messages, embeds, media, webhooks and announcement crossposting where permitted.

LINE, KakaoTalk and Zalo integrations must use supported Official Account/business messaging capabilities.

Do not confuse business messaging APIs with public social feed publishing.

## C. Publishing Platforms

Initial platforms:

- Reddit
- WordPress
- Ghost
- DEV Community
- Medium
- Substack
- Naver Cafe
- WeChat Official Accounts

Potential content:

- Articles
- Blog posts
- Text submissions
- Link submissions
- Image submissions
- Discussions
- Announcements
- Long-form content

Platform-specific requirements:

Reddit:
- Select subreddit.
- Text, link and image submissions where supported.
- Titles.
- Flair where supported.
- Respect app approval and API commercial rules.

WordPress:
- Articles.
- Media.
- Featured images.
- Categories and tags.
- Drafts.
- Scheduling.
- Publication.

Ghost:
- Articles.
- Tags.
- Media.
- Drafts.
- Publication.

DEV Community:
- Article creation and publication through authorized supported APIs.

Medium:
- Support existing authorized integrations only under the product's integration policy.
- Do not assume new tokens or integrations can be created through an unsupported public API.

Substack:
- Do not assume general-purpose official publishing API access exists.
- Integrate only if a supported official method is verified.

Naver Cafe:
- Authorized community publishing where supported.

WeChat Official Accounts:
- Article draft creation and publishing where eligible.
- Keep WeChat Channels separate; do not assume they share the same API.

# 12. Integration Authentication and Onboarding

Support two connection approaches where the platform permits:

1. OAuth or official authorization/onboarding.
2. Manual access-token/API credential configuration.

For Facebook, Instagram and WhatsApp:

- Support manual token configuration initially.
- Architect the backend for future official OAuth/onboarding.
- Keep the product-specific Meta authorization flows separate.
- Do not assume all Meta products use identical tokens, scopes or permission models.

For other platforms, implement the official OAuth, bot-token, API-key or account authorization method.

Never store raw credentials in plaintext.

Use authenticated encryption at rest, with keys managed outside the database.

Do not return raw tokens to the frontend after successful configuration.

Implement:

- Credential validation.
- Connection status.
- Token expiration.
- Reauthorization.
- Disconnection.
- Permission checks.
- Webhook verification.
- Integration health status.

## Integration tutorials

Some integrations require users to obtain tokens and IDs from developer portals.

Provide a reusable tutorial onboarding system.

The first publishing attempt for an integration requiring manual configuration should display its tutorial.

Persist tutorial state in the database.

Suggested data:

- User ID
- Organization ID
- Platform
- Tutorial version
- First attempt timestamp
- Completion timestamp
- Acknowledgement status

Show once per user/platform/tutorial version. Allow users to reopen tutorials.

Dismissing a tutorial must never bypass credential validation.

# 13. Publishing Engine

This is one of the most important backend modules.

Each selected destination must produce an independent publishing job.

Example:

A post selected for Instagram, Facebook, X and Telegram creates four independent jobs.

One failure must not stop the other destinations.

Each job must contain:

- Organization ID
- Content ID
- Content version
- Destination ID
- Platform
- Scheduled time
- Responsible member
- State
- Retry count
- Attempt metadata
- API response
- Error information
- External post ID
- Idempotency key

## Job states

- Pending
- Scheduled
- Processing
- Published
- Failed
- Cancelled
- Requires Manual Action
- Awaiting Confirmation

## Aggregate content states

- Draft
- Awaiting Review
- Approved
- Scheduled
- Publishing
- Partially Published
- Published
- Failed

Never report complete success while any required destination remains unpublished.

## Queue requirements

Use Redis and BullMQ or an equivalent durable queue.

Implement:

- Immediate publishing.
- Scheduled publishing.
- Retry handling.
- Dead-letter handling.
- Worker concurrency controls.
- Priorities.
- Graceful shutdown.
- Job monitoring.
- Failure reporting.
- Cancellation.
- Rescheduling.
- Time-zone handling.
- Per-destination schedules.

The frontend must never control scheduling through browser timers.

## Idempotency and concurrency

Implement:

- Unique operation keys.
- Database uniqueness constraints.
- Atomic job state transitions.
- Distributed locks where appropriate.
- Transactional usage accounting.
- Duplicate submission protection.
- Duplicate click protection.
- Retry protection.
- Schedule-change protection.
- Approval race protection.
- Subscription expiration checks.
- Revoked-member execution protection.

External APIs may not provide native idempotency. In those cases, use internal operation tracking, locks, reconciliation and external post ID storage.

A network timeout does not prove that publication failed. Use an Awaiting Confirmation state where appropriate and reconcile before retrying to prevent duplicates.

## Retry policy

Retry transient errors using exponential backoff with jitter.

Do not retry permanent errors blindly.

Examples of permanent or action-required errors:

- Invalid credentials.
- Insufficient permissions.
- Unsupported content format.
- Account restriction.
- Invalid destination.
- Platform rejection.

Prompt reauthorization where appropriate.

Persist every attempt and its result.

# 14. Content Calendar and Media Library

## Workspace overview

The organization workspace overview should provide a reliable summary of content and publishing activity for the active organization.

### Summary cards

Show:

- Published content count for the selected period, with change against the previous equivalent period.
- Scheduled content count and the next scheduled publication time.
- Pending approval count, highlighting items that require the current user's action where permissions allow.
- Publication success rate as a percentage, with change against the previous equivalent period.

Use explicit labels and distinguish content-item counts from per-destination publishing-job counts. A multi-destination post is one content item but can have multiple independent destination jobs. Do not count a partially published item as fully published.

### Publishing activity and workspace health

- Show a publishing activity chart for the selected period, based on confirmed successful publications. Support daily, weekly and monthly buckets as appropriate to the range.
- Provide day, week, month and year reporting periods. Compare a period only with its equivalent preceding period.
- Define success rate as published destination jobs divided by completed destination jobs (published plus failed). Exclude scheduled, pending, processing, cancelled, awaiting-confirmation and manual-action jobs. Show the unavailable state rather than a misleading percentage when there is no denominator.
- Show plan and usage information only when the organization has the relevant subscription and usage data, such as publishing allowance, team capacity and storage. Link to the appropriate plan or usage details.
- Never fabricate missing metrics, trends or usage values.

### Upcoming content

- Show upcoming scheduled posts for today in the workspace's configured time zone, including local time, title, destinations and current status (for example, ready or awaiting approval).
- Order entries by their next scheduled destination time. For a post with different destination schedules, show each applicable time clearly.
- When there are no scheduled posts for today, show: "No scheduled posts available."
- Provide a link to the calendar and allow an authorized user to open and edit an item.

### Recent activity

- Show a chronological, organization-scoped feed of relevant events, such as publication success or failure, approval decisions, destination connection issues and schedule changes.
- Include the event, affected content or destination, actor where applicable, and a human-readable time; link to the relevant detail view when authorized.
- Source activity from persisted audit or event records, not transient client-side state.

## Calendar

Provide organization-scoped calendar views with:

- Month view.
- Week view.
- Day view.
- Items grouped or filterable by scheduled, published, failed, pending approval, processing and cancelled state.
- Filters for destination, platform, state and content owner where the user's permissions allow.
- Day, week, month and year reporting summaries for scheduled, published and failed destination jobs, with counts and rates. Keep year-to-date reporting distinct from the month/week/day calendar navigation views.
- A clear empty state when the selected range has no matching content.
- Opening an item to inspect its content, destination schedules, approval state, publication attempts and results.
- Editing and rescheduling by authorized users, with validation against destination capabilities, approval rules and subscription entitlements.
- Cancellation of eligible scheduled jobs, with the resulting state visible in the calendar.
- Per-destination scheduling: each destination job can have its own scheduled time and status even when it belongs to the same content item.
- Display times in the workspace time zone, allow the applicable schedule time zone to be selected where supported, and persist timestamps in UTC alongside the IANA time-zone identifier used to interpret the schedule.
- Confirmation and audit history for schedule changes; changing one destination's schedule must not silently change other destination jobs.
- Clear status labels so pending approval, scheduled, publishing, published, failed, awaiting confirmation and manual action are never conflated.

Calendar counts and percentages must be derived from persisted content, approval and publishing-job state. For multi-destination content, identify whether a displayed value counts content items or destination jobs. A partially published item must remain distinguishable from a fully published item.

## Implementation dependencies

Define the calendar, dashboard metrics and scheduling data requirements during architecture and schema design. Build the content and destination model, approval lifecycle and shared date/time-zone helpers before relying on them in calendar endpoints or UI. Implement actual scheduling, rescheduling and publication outcomes as part of the durable publishing engine; build the live calendar and overview against those persisted states after that foundation is available. Do not implement scheduling with browser timers or placeholder statistics.

## Media library

Support:

- Images.
- Videos.
- Documents.
- Preview.
- Search.
- Organization.
- Reuse.
- Upload.
- Deletion.
- Metadata.
- Platform-specific dimension, aspect ratio, duration and file-size validation.

Store media in object storage, not as database blobs.

Use secure upload authorization and appropriate access controls.

# 15. Notifications and Realtime Updates

Support in-app and email notifications for:

- Invitations received.
- Invitations accepted.
- Invitations revoked.
- Content submitted.
- Content approved.
- Content rejected.
- Changes requested.
- Publication success.
- Publication failure.
- Manual action required.
- Account disconnected.
- Token expired.
- Subscription expiry.
- Usage thresholds.

Use a realtime notification channel for relevant updates.

Notifications must be tenant-scoped and authorized.

Do not report manual publishing completion as API-confirmed success.

# 16. Analytics

Use only metrics made available through authorized APIs.

Potential metrics:

- Publication counts.
- Successful publications.
- Failed publications.
- Pending publications.
- Views.
- Likes.
- Comments.
- Shares.
- Reach.
- Impressions.

Support reports by:

- Organization.
- Publishing category.
- Platform.
- Account.
- Post.
- Time period.

Missing metrics must be represented as unavailable, not fabricated or assumed to be zero.

# 17. Billing and Usage

Build billing as an independent module.

Support:

- Organization subscriptions.
- Plans.
- Billing intervals.
- Member capacity.
- Feature entitlements.
- Category access.
- Free daily usage.
- X API usage and markup.
- Invoices.
- Payment history.
- Subscription status.
- Expiration.
- Renewal.
- Upgrade and downgrade.

Do not assume a payment provider without documenting the choice and integration requirements.

Make payment provider integration replaceable.

Enforce usage limits transactionally.

Ensure retries and duplicated requests cannot consume additional quota.

# 18. Audit Logs

Create an organization-scoped audit trail.

Track:

- Organization creation and updates.
- Subscription changes.
- Invitations and revocations.
- Role changes.
- Destination assignments.
- Integration connections.
- Reauthorization.
- Content creation and editing.
- Approval decisions.
- Publishing actions.
- Publishing failures.
- Member revocation transfers.
- Administrative actions.

Each event should include:

- Organization.
- Actor.
- Action.
- Timestamp.
- Resource type.
- Resource ID.
- Relevant before/after metadata where appropriate.
- Request or correlation ID.

Audit logs must be immutable to ordinary organization members.

# 19. REST API and Backend Standards

Use `/api/v1`.

Provide OpenAPI documentation.

Implement:

- Request validation.
- Response serialization.
- Centralized error handling.
- Pagination.
- Filtering.
- Sorting.
- Authentication middleware.
- Email verification middleware.
- Organization membership middleware.
- RBAC middleware.
- Destination assignment middleware.
- Subscription entitlement middleware.
- Rate limiting.
- Request correlation IDs.
- Structured logging.

Rate limits must cover:

- Authentication.
- OTP.
- Password reset.
- Invitations.
- Publishing.
- Content creation.
- Platform connections.
- API usage.

Apply user, organization and IP-level limits where appropriate.

Platform-specific rate limits must be handled separately.

Never return raw external credentials.

# 20. Suggested Backend Modules

Use clear domain boundaries. Suggested modules:

- auth
- users
- organizations
- memberships
- invitations
- roles
- permissions
- subscriptions
- billing
- usage
- integrations
- destinations
- content
- media
- approvals
- publishing
- publishing-queue
- platform-adapters
- calendar
- notifications
- analytics
- audit
- tutorials
- webhooks

Use service, repository and controller separation where it provides meaningful value.

Avoid circular dependencies.

Keep platform-specific adapters isolated behind stable interfaces.

# 21. Database Design

Design a normalized relational schema.

At minimum, evaluate entities for:

- User
- Organization
- OrganizationMembership
- Invitation
- Role
- Permission
- MembershipPermission
- SubscriptionPlan
- Subscription
- SubscriptionEntitlement
- BillingRecord
- UsageRecord
- Integration
- ExternalAccount
- DestinationAssignment
- Content
- ContentVersion
- ContentMedia
- ContentDestination
- ApprovalPolicy
- ApprovalRequest
- ApprovalReviewer
- ApprovalAction
- PublishingJob
- PublishingAttempt
- PublishingResult
- MediaAsset
- Notification
- TutorialProgress
- AuditLog
- PlatformPricing
- PlatformUsageLedger
- WebhookEvent

This is an initial entity checklist, not a requirement to create every table exactly as named. Refine it based on normalized relationships and lifecycle requirements.

Use foreign keys, unique constraints, indexes and transactions.

Design tenant-scoped uniqueness carefully.

Document entity relationships and important constraints.

# 22. Testing Requirements

Build automated tests from the beginning.

Required test categories:

- Unit tests.
- Integration tests.
- API tests.
- Authentication tests.
- Authorization tests.
- Tenant isolation tests.
- Subscription tests.
- Free daily quota tests.
- Destination assignment tests.
- Approval workflow tests.
- Concurrent approval tests.
- Publishing idempotency tests.
- Queue concurrency tests.
- Retry and dead-letter tests.
- Member revocation and transfer tests.
- Token encryption tests.
- Webhook verification tests.
- Integration adapter tests.

Use mocked external APIs for automated tests. Do not depend on real production platform accounts in routine CI tests.

Test failure scenarios, not just happy paths.

# 23. Required Architecture Deliverables Before Coding

Before implementation, produce:

1. System architecture.
2. Module and dependency breakdown.
3. Database schema.
4. Entity relationship diagram.
5. REST API endpoint specification.
6. Authentication and session design.
7. Organization and tenant isolation design.
8. RBAC and destination assignment model.
9. Subscription and entitlement model.
10. Integration adapter architecture.
11. Platform capability registry.
12. Approval workflow design.
13. Publishing queue and concurrency design.
14. Idempotency and retry strategy.
15. Usage and billing architecture.
16. Notification and webhook architecture.
17. Security and encryption design.
18. Testing strategy.
19. Environment variable specification.
20. Development milestones and implementation order.

Explain significant design decisions and trade-offs.

Do not start building the full product before these deliverables are reviewed.

# 24. Implementation Milestones

Build in controlled phases.

Suggested order:

Phase 1: Project foundation, database, configuration and infrastructure.

Phase 2: Authentication, email verification, sessions and organization onboarding.

Phase 3: Membership, invitations, roles, permissions and destination assignments.

Phase 4: Subscription, entitlements, billing foundation and usage accounting.

Phase 5: Integration framework, credential encryption, account connections and platform capability registry.

Phase 6: Content management, normalization, media library and content versioning.

Phase 7: Approval policies, requests and review workflows.

Phase 8: Publishing engine, durable queues, scheduling, idempotency, retries and reconciliation.

Phase 9: Initial platform adapters and webhooks.

Phase 10: Notifications, analytics, tutorials and audit logs.

Phase 11: Security hardening, performance, observability and deployment preparation.

Do not attempt to implement all platforms at once. Validate the adapter architecture with a small number of representative integrations before expanding.

# 25. Final Engineering Rules

- No hardcoded secrets.
- No undocumented APIs.
- No fabricated platform capabilities.
- No frontend-only enforcement of business rules.
- No unbounded retries.
- No in-memory-only publishing queue.
- No cross-tenant data leakage.
- No plaintext external tokens.
- No duplicate publication caused by retries.
- No false publication-success reporting.
- No untested destructive member revocation.
- No unnecessary abstractions.
- No monolithic integration service.
- No implementation that bypasses subscription or destination authorization.

Produce clean, typed, maintainable and documented code.

The backend must be designed for reliability and future platform expansion, not merely for demonstrating a working prototype.


 