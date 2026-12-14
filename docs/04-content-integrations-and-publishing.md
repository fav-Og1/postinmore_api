# 04. Content, Integrations, and Publishing

**Source references:** Master Backend Prompt §§10–16, 20.

## Content lifecycle

Content exists independently from delivery jobs. Store the original body and a normalized structured representation, content type, attachments, destination selections, per-platform variants, approval state, version history, schedule, and publication results. Do not generate content with AI in the initial release. Parse supported Markdown-like syntax into a safe AST/normalized model; do not forward raw Markdown blindly. Preserve escaped or malformed syntax safely and render previews consistently with the client.

## Adapter and capability model

Each platform adapter declares authentication, media/content types, direct and scheduled capabilities, stories/status support, constraints, account eligibility, permissions, rate limits, analytics, and mode. Capability checks occur before submission and again in the worker. An unavailable direct API may be unsupported or notification-assisted only when explicitly allowed; notification delivery cannot be reported as confirmed publication.

The initial catalog in the master prompt includes social networks (Facebook, Instagram, TikTok, X, LinkedIn, Threads, Pinterest, YouTube, Bluesky, Mastodon, Tumblr, VK, Odnoklassniki, WeChat Official Accounts, Douyin), community/messaging (WhatsApp Business, Telegram, Discord, LINE, KakaoTalk, Zalo), and publishing platforms (Reddit, WordPress, Ghost, DEV, Medium, Substack, Naver Cafe, WeChat Official Accounts). Build the registry and prioritized verified adapters incrementally; do not imply every listed platform is enabled on day one.

Important boundaries: WhatsApp Status is not a Cloud API publishing feature; Stories depend on account and official permission eligibility; business messaging is distinct from public feeds. Medium, Substack, and all region-specific APIs require verification of currently supported official authorization and publishing methods before implementation. Keep WeChat Official Accounts distinct from WeChat Channels.

## Account connections and tutorials

Organization integration credentials are encrypted at rest; a member assignment does not own credentials. Do not return secrets to the client. Facebook and Instagram use Post for Me through the shared platform-provider boundary; Postinmore retains its own content, approval, scheduling, job, and history records. WhatsApp and other integrations keep their own connection contracts. See [the Post for Me integration reference](13-post-for-me-integration.md).

## Publishing engine

Create one delivery job per destination and an aggregate content state. Persist schedule timezone and UTC execution time. Suggested delivery states include draft, awaiting approval, approved, scheduled, queued, publishing, published, partially published, failed, cancelled, and notification required; retain attempt-level outcomes. Idempotency keys prevent duplicate jobs. Workers re-check content version, approval, member authorization, subscription, destination assignment, capability, rate limits, and usage before calling providers. Retry transient errors with bounded exponential backoff and jitter; classify permanent validation, permission, and unsupported errors without retrying.

Free daily usage is reserved and finalized transactionally per social platform and calendar day. Each destination job consumes only its platform's allowance after that destination publishes successfully; a successful YouTube post does not block Facebook or Instagram. A retry references the same operation. Multi-destination partial success consumes allowances only for destinations that succeeded.

## Calendar, media, notifications, analytics

Calendar queries are organization-scoped and timezone-aware. Media is stored in object storage; database rows hold ownership, metadata, processing state, and references. Enforce file size/type checks, malware scanning/processing policy, and signed short-lived access. Realtime events report job transitions only to authorized organization members. Analytics distinguish provider-reported facts from estimates. Audit logs record actor, organization, action, resource, result, and timestamp.

X API billable operations record provider operation, quantity, official cost, configured 20% markup, total, estimate/actual status, organization and timestamp. Pricing is versioned/configurable, never hardcoded; retry and duplicate webhook handling must not double-bill.
