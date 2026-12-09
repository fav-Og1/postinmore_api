import type { ExternalPlatform } from "../../generated/prisma/client.js";
import { ProviderOperationError, type PlatformAdapter, type ProviderPublishInput, type ProviderPublishResult } from "./provider.contract.js";
import { outstandClient } from "./outstand.client.js";

type JsonRecord = Record<string, unknown>;
function isRecord(value: unknown): value is JsonRecord { return typeof value === "object" && value !== null && !Array.isArray(value); }

export class OutstandMetaAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform;
  private readonly network: "facebook" | "instagram";

  constructor(platform: "FACEBOOK" | "INSTAGRAM") {
    this.platform = platform;
    this.network = platform === "FACEBOOK" ? "facebook" : "instagram";
  }

  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.provider !== "OUTSTAND") throw new ProviderOperationError("OUTSTAND_PROVIDER_MISMATCH", "This account is not connected through Outstand", false);
    if (input.platform !== this.platform || !input.externalAccountId || !input.platformAccountId) throw new ProviderOperationError("OUTSTAND_ACCOUNT_MAPPING_INVALID", "The connected account mapping is incomplete", false);
    for (const media of input.media) {
      if (!media.accessUrl.startsWith("https://")) throw new ProviderOperationError("OUTSTAND_MEDIA_URL_INVALID", "Publishing media must be available over HTTPS", false);
    }
    const payload = {
      accounts: [input.externalAccountId],
      containers: [{ content: input.text, ...(input.media.length ? { media: input.media.map((asset) => ({ url: asset.accessUrl, filename: asset.filename })) } : {}) }],
    };
    const response = await outstandClient.createPost(payload);
    const post = isRecord(response.post) ? response.post : null;
    const postId = typeof post?.id === "string" ? post.id : undefined;
    if (response.success !== true || !postId) throw new ProviderOperationError("OUTSTAND_POST_RESPONSE_INVALID", "Outstand did not return a post identifier", false, true);
    const connected = Array.isArray(post?.socialAccounts) ? post.socialAccounts.filter(isRecord) : [];
    if (!connected.some((account) => account.id === input.externalAccountId && account.network === this.network)) {
      throw new ProviderOperationError("OUTSTAND_TARGET_ACCOUNT_DROPPED", "Outstand did not resolve the selected social account", false, true, { outstandPostId: postId });
    }
    return {
      status: "AWAITING_CONFIRMATION",
      providerPostId: postId,
      linkStatus: "PENDING",
      nextStatusCheckAt: new Date(Date.now() + 30_000),
      platformResponse: { outstandPostId: postId, accepted: true, accountId: input.externalAccountId },
    };
  }

  async reconcile(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    const postId = input.providerPostId;
    if (!postId) throw new ProviderOperationError("OUTSTAND_POST_ID_MISSING", "The Outstand post identifier is missing", false);
    const response = await outstandClient.getPost(postId);
    const post = isRecord(response.post) ? response.post : null;
    const accounts = Array.isArray(post?.socialAccounts) ? post.socialAccounts.filter(isRecord) : [];
    const account = accounts.find((item) => item.id === input.externalAccountId && item.network === this.network);
    if (response.success !== true || !account) throw new ProviderOperationError("OUTSTAND_POST_RESULT_INVALID", "Outstand did not return the selected account result", true);
    if (account.status === "published") {
      const externalPostId = typeof account.platformPostId === "string" ? account.platformPostId : undefined;
      const externalPostUrl = typeof account.platformPostUrl === "string" ? account.platformPostUrl : undefined;
      return {
        status: "PUBLISHED", providerPostId: postId,
        ...(externalPostId ? { externalPostId } : {}), ...(externalPostUrl ? { externalPostUrl } : {}),
        linkStatus: externalPostUrl ? "AVAILABLE" : "UNAVAILABLE",
        platformResponse: { outstandStatus: account.status, platformPostId: externalPostId ?? null },
      };
    }
    if (account.status === "failed") {
      throw new ProviderOperationError("OUTSTAND_DESTINATION_FAILED", typeof account.error === "string" ? account.error.slice(0, 500) : "Outstand could not publish this destination", false, false, { outstandPostId: postId });
    }
    return { status: "AWAITING_CONFIRMATION", providerPostId: postId, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 60_000), platformResponse: { outstandStatus: "pending" } };
  }
}
