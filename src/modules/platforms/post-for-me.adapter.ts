import type { ExternalPlatform } from "../../generated/prisma/client.js";
import { ProviderOperationError, type PlatformAdapter, type ProviderPublishInput, type ProviderPublishResult } from "./provider.contract.js";
import { postForMeClient } from "./post-for-me.client.js";

export class PostForMeAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform;
  constructor(platform: "FACEBOOK" | "INSTAGRAM" | "TIKTOK") { this.platform = platform; }

  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.provider !== "POST_FOR_ME" || !input.externalAccountId || !input.publishingJobId) throw new ProviderOperationError("POST_FOR_ME_ACCOUNT_INVALID", "The Post for Me account mapping is missing", false);
    if (this.platform === "TIKTOK" && (input.media.length !== 1 || !input.media[0]!.mimeType.startsWith("video/"))) throw new ProviderOperationError("TIKTOK_VIDEO_REQUIRED", "Post for Me TikTok publishing requires exactly one video", false);
    for (const media of input.media) if (!media.accessUrl.startsWith("https://")) throw new ProviderOperationError("POST_FOR_ME_MEDIA_URL_INVALID", "Publishing media must be available over HTTPS", false);
    const post = await postForMeClient.createPost({ externalId: input.publishingJobId, caption: input.text, accountId: input.externalAccountId, media: input.media.map((item, index) => ({ url: item.accessUrl, index })) });
    const status = typeof post.status === "string" ? post.status : "processing";
    return { status: "AWAITING_CONFIRMATION", providerPostId: String(post.id), linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 30_000), platformResponse: { provider: "POST_FOR_ME", status } };
  }

  async reconcile(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (!input.providerPostId) throw new ProviderOperationError("POST_FOR_ME_POST_ID_MISSING", "The Post for Me post identifier is missing", false);
    const post = await postForMeClient.getPost(input.providerPostId);
    const status = typeof post.status === "string" ? post.status : "";
    if (status === "processed") {
      const results = await postForMeClient.getPostResults(input.providerPostId, input.externalAccountId);
      const result = results.find((item) => item.social_account_id === input.externalAccountId);
      if (!result) throw new ProviderOperationError("POST_FOR_ME_RESULT_PENDING", "Post for Me has not returned this account's publishing result yet", true);
      if (result.success !== true) {
        const error = result.error && typeof result.error === "object" ? result.error as Record<string, unknown> : {};
        const message = typeof error.message === "string" ? error.message.slice(0, 500) : "Post for Me could not publish this destination";
        throw new ProviderOperationError("POST_FOR_ME_DESTINATION_FAILED", message, false, false, { provider: "POST_FOR_ME", status, resultId: result.id });
      }
      const platformData = result.platform_data && typeof result.platform_data === "object" ? result.platform_data as Record<string, unknown> : {};
      const externalPostId = typeof platformData.id === "string" ? platformData.id : undefined;
      const externalPostUrl = typeof platformData.url === "string" ? platformData.url : undefined;
      return { status: "PUBLISHED", providerPostId: input.providerPostId, ...(externalPostId ? { externalPostId } : {}), ...(externalPostUrl ? { externalPostUrl } : {}), linkStatus: externalPostUrl ? "AVAILABLE" : "UNAVAILABLE", platformResponse: { provider: "POST_FOR_ME", status, resultId: result.id } };
    }
    if (status === "draft") throw new ProviderOperationError("POST_FOR_ME_POST_DRAFT", "Post for Me left the publishing request as a draft", false);
    if (status === "processing" || status === "scheduled") return { status: "AWAITING_CONFIRMATION", providerPostId: input.providerPostId, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 60_000), platformResponse: { provider: "POST_FOR_ME", status } };
    throw new ProviderOperationError("POST_FOR_ME_POST_STATUS_INVALID", "Post for Me returned an unrecognized post status", true, false, { status });
  }
}
