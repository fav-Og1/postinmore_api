import type { ExternalPlatform } from "../../generated/prisma/client.js";
import { storageProvider } from "../media/storage.js";
import { ProviderOperationError, type PlatformAdapter, type ProviderPublishInput, type ProviderPublishResult } from "./provider.contract.js";

type Json = Record<string, unknown>;
async function jsonRequest(url: string, init: RequestInit, write = false): Promise<{ body: Json; headers: Headers }> {
  let response: Response;
  try { response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) }); }
  catch { throw new ProviderOperationError("PROVIDER_NETWORK_ERROR", "The platform did not return a confirmed response", true, write); }
  const body = await response.json().catch(() => ({})) as Json;
  if (!response.ok) {
    const retryable = response.status === 429 || response.status >= 500;
    const nestedError = body.error as Json | undefined;
    const reason = typeof nestedError?.code === "string" ? nestedError.code : typeof nestedError?.status === "string" ? nestedError.status : undefined;
    const message = typeof nestedError?.message === "string" ? nestedError.message.slice(0, 500) : "The platform rejected the publishing request";
    throw new ProviderOperationError(`PROVIDER_HTTP_${response.status}`, message, retryable, write && response.status >= 500, { operation: new URL(url).pathname, httpStatus: response.status, ...(reason ? { providerReason: reason } : {}), providerMessage: message });
  }
  const providerError = body.error as Json | undefined;
  if (providerError && typeof providerError.code === "string" && !["ok", "0"].includes(providerError.code.toLowerCase())) {
    const message = typeof providerError.message === "string" ? providerError.message.slice(0, 500) : "The platform returned an application error";
    throw new ProviderOperationError(`PROVIDER_API_${providerError.code.slice(0, 80)}`, message, false, false, { operation: new URL(url).pathname, providerReason: providerError.code, providerMessage: message, ...(typeof providerError.log_id === "string" ? { providerLogId: providerError.log_id } : {}) });
  }
  return { body, headers: response.headers };
}

class XAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform = "X";
  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.media.length > 4) throw new ProviderOperationError("X_TOO_MANY_MEDIA", "X posts support up to four images", false);
    const videos = input.media.filter((asset) => asset.mimeType.startsWith("video/"));
    const images = input.media.filter((asset) => asset.mimeType.startsWith("image/"));
    if (input.media.some((asset) => !asset.mimeType.startsWith("image/") && !asset.mimeType.startsWith("video/"))) throw new ProviderOperationError("X_MEDIA_TYPE_UNSUPPORTED", "X posts support image or video media", false);
    if ((videos.length && (videos.length !== 1 || input.media.length !== 1)) || (!videos.length && images.length !== input.media.length)) throw new ProviderOperationError("X_MEDIA_COMBINATION_UNSUPPORTED", "Attach one video or up to four images to an X post", false);
    const mediaIds: string[] = [];
    for (const media of input.media) {
      if (media.mimeType.startsWith("image/") && !["image/jpeg", "image/png", "image/webp"].includes(media.mimeType)) throw new ProviderOperationError("X_IMAGE_FORMAT_UNSUPPORTED", "X accepts JPEG, PNG, or WebP images", false);
      if (media.mimeType.startsWith("video/") && !["video/mp4", "video/quicktime"].includes(media.mimeType)) throw new ProviderOperationError("X_VIDEO_FORMAT_UNSUPPORTED", "X accepts MP4 or MOV video", false);
      const bytes = await storageProvider.readObject(media.storageBucket, media.storageKey);
      const category = media.mimeType.startsWith("video/") ? "tweet_video" : "tweet_image";
      const initialized = await jsonRequest("https://api.x.com/2/media/upload?command=INIT", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ media_type: media.mimeType, total_bytes: bytes.byteLength, media_category: category }) }, true);
      const initData = initialized.body.data as Json | undefined;
      const mediaId = typeof initData?.id === "string" ? initData.id : undefined;
      if (!mediaId) throw new ProviderOperationError("X_MEDIA_INIT_INVALID", "X did not return a media upload ID", false, true);
      const chunkSize = 4 * 1024 * 1024;
      try {
        for (let offset = 0, segment = 0; offset < bytes.byteLength; offset += chunkSize, segment += 1) {
          const chunk = bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunkSize));
          const form = new FormData();
          form.set("command", "APPEND"); form.set("media_id", mediaId); form.set("segment_index", String(segment));
          form.set("media", new Blob([Uint8Array.from(chunk).buffer], { type: media.mimeType }), "media");
          const appended = await fetch("https://api.x.com/2/media/upload", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}` }, body: form, signal: AbortSignal.timeout(120_000) });
          if (!appended.ok) throw new ProviderOperationError(`X_MEDIA_APPEND_HTTP_${appended.status}`, "X rejected a media upload chunk", appended.status === 429 || appended.status >= 500, true);
        }
      } catch (error) { if (error instanceof ProviderOperationError) throw error; throw new ProviderOperationError("X_MEDIA_UPLOAD_UNCERTAIN", "X may have received the media; retry after checking the connection", false, true); }
      const finalized = await jsonRequest("https://api.x.com/2/media/upload?command=FINALIZE", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ media_id: mediaId }) }, true);
      const finalizeData = finalized.body.data as Json | undefined;
      const processing = finalizeData?.processing_info as Json | undefined;
      if (processing?.state === "failed") throw new ProviderOperationError("X_MEDIA_PROCESSING_FAILED", "X could not process the uploaded media", false);
      if (processing && processing.state !== "succeeded") throw new ProviderOperationError("X_MEDIA_PROCESSING_PENDING", "X is still processing the uploaded media; try publishing again shortly", true, true, { mediaId, processingState: processing.state });
      mediaIds.push(mediaId);
    }
    const payload = { text: input.text, ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}) };
    await input.beforeBillableOperation?.();
    const { body } = await jsonRequest("https://api.x.com/2/tweets", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: JSON.stringify(payload) }, true);
    const data = body.data as Json | undefined;
    if (typeof data?.id !== "string") throw new ProviderOperationError("X_POST_ID_MISSING", "X returned no post identifier", false, true);
    return { status: "PUBLISHED", externalPostId: data.id, externalPostUrl: `https://x.com/i/status/${data.id}`, linkStatus: "AVAILABLE", platformResponse: { id: data.id, mediaIds } };
  }
  async reconcile(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (!input.externalMediaId) throw new ProviderOperationError("X_RECONCILIATION_UNAVAILABLE", "No X post ID is available", false);
    const { body } = await jsonRequest(`https://api.x.com/2/tweets/${encodeURIComponent(input.externalMediaId)}?tweet.fields=id`, { headers: { authorization: `Bearer ${input.accessToken}` } });
    const data = body.data as Json | undefined;
    if (typeof data?.id !== "string") throw new ProviderOperationError("X_POST_NOT_FOUND", "X did not confirm the post", true);
    return { status: "PUBLISHED", externalPostId: data.id, linkStatus: "UNAVAILABLE" };
  }
}

class LinkedInAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform = "LINKEDIN";
  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.media.length > 1) throw new ProviderOperationError("LINKEDIN_MEDIA_COMBINATION_UNSUPPORTED", "LinkedIn publishing currently supports one image per post", false);
    const media = input.media[0];
    let assetUrn: string | undefined;
    if (media) {
      if (!["image/jpeg", "image/png", "image/gif"].includes(media.mimeType)) throw new ProviderOperationError("LINKEDIN_IMAGE_FORMAT_UNSUPPORTED", "LinkedIn accepts JPEG, PNG, or GIF images for this post", false);
      const bytes = await storageProvider.readObject(media.storageBucket, media.storageKey);
      let registered: Response;
      try {
        registered = await fetch("https://api.linkedin.com/v2/assets?action=registerUpload", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json", "X-Restli-Protocol-Version": "2.0.0" }, body: JSON.stringify({ registerUploadRequest: { recipes: ["urn:li:digitalmediaRecipe:feedshare-image"], owner: input.externalAccountId.startsWith("urn:li:") ? input.externalAccountId : `urn:li:person:${input.externalAccountId}`, serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }], supportedUploadMechanism: ["SYNCHRONOUS_UPLOAD"] } }), signal: AbortSignal.timeout(60_000) });
      } catch { throw new ProviderOperationError("LINKEDIN_IMAGE_REGISTER_NETWORK_ERROR", "LinkedIn did not confirm the image upload registration", true); }
      const registration = await registered.json().catch(() => ({})) as Json;
      if (!registered.ok) throw new ProviderOperationError(`LINKEDIN_IMAGE_REGISTER_HTTP_${registered.status}`, "LinkedIn rejected the image upload registration", registered.status === 429 || registered.status >= 500, registered.status >= 500, { httpStatus: registered.status });
      const value = registration.value as Json | undefined;
      const asset = typeof value?.asset === "string" ? value.asset : undefined;
      const mechanism = value?.uploadMechanism as Json | undefined;
      const uploadRequest = mechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"] as Json | undefined;
      const uploadUrl = typeof uploadRequest?.uploadUrl === "string" ? uploadRequest.uploadUrl : undefined;
      if (!asset || !uploadUrl) throw new ProviderOperationError("LINKEDIN_IMAGE_REGISTER_INVALID", "LinkedIn returned an incomplete image upload registration", false, true);
      const parsedUploadUrl = new URL(uploadUrl);
      if (parsedUploadUrl.protocol !== "https:" || !(parsedUploadUrl.hostname === "linkedin.com" || parsedUploadUrl.hostname.endsWith(".linkedin.com"))) throw new ProviderOperationError("LINKEDIN_IMAGE_UPLOAD_URL_INVALID", "LinkedIn returned an invalid image upload URL", false, true);
      let uploadResponse: Response;
      try {
        uploadResponse = await fetch(parsedUploadUrl, { method: "PUT", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": media.mimeType }, body: Buffer.from(bytes), signal: AbortSignal.timeout(180_000) });
      } catch { throw new ProviderOperationError("LINKEDIN_IMAGE_UPLOAD_UNCERTAIN", "LinkedIn may have received the image; check the publishing job before retrying", false, true); }
      if (!uploadResponse.ok) throw new ProviderOperationError(`LINKEDIN_IMAGE_UPLOAD_HTTP_${uploadResponse.status}`, "LinkedIn rejected the uploaded image", uploadResponse.status === 429 || uploadResponse.status >= 500, uploadResponse.status >= 500, { httpStatus: uploadResponse.status });
      assetUrn = asset;
    }
    const author = input.externalAccountId.startsWith("urn:li:") ? input.externalAccountId : `urn:li:person:${input.externalAccountId}`;
    const { body, headers } = assetUrn
      ? await jsonRequest("https://api.linkedin.com/v2/ugcPosts", {
        method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
        body: JSON.stringify({ author, lifecycleState: "PUBLISHED", specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text: input.text }, shareMediaCategory: "IMAGE", media: [{ status: "READY", media: assetUrn }] } }, visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" } }),
      }, true)
      : await jsonRequest("https://api.linkedin.com/rest/posts", {
        method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json", "LinkedIn-Version": "202601", "X-Restli-Protocol-Version": "2.0.0" },
        body: JSON.stringify({ author, commentary: input.text, visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false }),
      }, true);
    const postId = headers.get("x-restli-id") ?? (typeof body.id === "string" ? body.id : undefined);
    if (!postId) throw new ProviderOperationError("LINKEDIN_POST_ID_MISSING", "LinkedIn returned no post identifier", false, true);
    const urnMatch = /^urn:li:(share|ugcPost):(\d+)$/.exec(postId);
    const permalinkUrn = urnMatch ? `urn:li:${urnMatch[1] === "share" ? "activity" : "ugcPost"}:${urnMatch[2]}` : undefined;
    const externalPostUrl = permalinkUrn ? `https://www.linkedin.com/feed/update/${permalinkUrn}/` : undefined;
    return { status: "PUBLISHED", externalPostId: postId, ...(externalPostUrl ? { externalPostUrl } : {}), linkStatus: externalPostUrl ? "AVAILABLE" : "UNAVAILABLE" };
  }
}

class TikTokAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform = "TIKTOK";
  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.media.length !== 1 || !input.media[0]!.mimeType.startsWith("video/")) throw new ProviderOperationError("TIKTOK_VIDEO_REQUIRED", "TikTok direct posting requires exactly one video", false);
    const media = input.media[0]!;
    const bytes = await storageProvider.readObject(media.storageBucket, media.storageKey);
    if (bytes.byteLength === 0) throw new ProviderOperationError("TIKTOK_VIDEO_EMPTY", "TikTok cannot publish an empty video file", false);
    const maxChunkSize = 64_000_000;
    // TikTok requires a single chunk to equal the entire video size for files
    // up to 64 MB. For larger files, use at least two chunks and put any
    // remainder in the last chunk (which may be up to 128 MB).
    const chunkSize = bytes.byteLength <= maxChunkSize
      ? bytes.byteLength
      : Math.min(maxChunkSize, Math.floor(bytes.byteLength / 2));
    // TikTok defines total_chunk_count as floor(video_size / chunk_size).
    const count = Math.floor(bytes.byteLength / chunkSize);
    if (count < 1 || count > 1_000) throw new ProviderOperationError("TIKTOK_VIDEO_CHUNK_COUNT_INVALID", "The video exceeds TikTok's supported upload chunk count", false);
    const creatorResult = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: "{}" });
    const creatorInfo = creatorResult.body.data as Json | undefined;
    const visibilityOptions = Array.isArray(creatorInfo?.privacy_level_options) ? creatorInfo.privacy_level_options.filter((value): value is string => typeof value === "string") : [];
    // Direct Post API clients that have not passed TikTok's audit may only
    // publish SELF_ONLY content. Never infer public visibility from the
    // creator's available options.
    const privacy = visibilityOptions.includes("SELF_ONLY") ? "SELF_ONLY" : undefined;
    if (!privacy) throw new ProviderOperationError("TIKTOK_PRIVATE_POST_REQUIRED", "TikTok requires this account and post to be private while the app is unaudited. Set the TikTok account to private, or complete the TikTok app audit before publishing publicly.", false, false, { operation: "/v2/post/publish/creator_info/query/", stage: "PRECHECK", privacyOptions: visibilityOptions });
    const initialized = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/video/init/", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ post_info: { title: input.text.slice(0, 2200), privacy_level: privacy, disable_duet: false, disable_comment: false, disable_stitch: false }, source_info: { source: "FILE_UPLOAD", video_size: bytes.byteLength, chunk_size: chunkSize, total_chunk_count: count } }) }, true);
    const data = initialized.body.data as Json | undefined;
    const publishId = typeof data?.publish_id === "string" ? data.publish_id : undefined;
    const uploadUrl = typeof data?.upload_url === "string" ? data.upload_url : undefined;
    if (!publishId || !uploadUrl) throw new ProviderOperationError("TIKTOK_UPLOAD_INIT_INVALID", "TikTok did not return the upload session", false, true);
    await input.persistExternalMediaId?.(publishId);
    try {
      for (let index = 0; index < count; index += 1) {
        const start = index * chunkSize;
        const chunkEndExclusive = index === count - 1 ? bytes.byteLength : Math.min(bytes.byteLength, start + chunkSize);
        const uploadChunk = bytes.subarray(start, chunkEndExclusive);
        const end = start + uploadChunk.byteLength - 1;
        const response = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": media.mimeType, "content-length": String(uploadChunk.byteLength), "content-range": `bytes ${start}-${end}/${bytes.byteLength}` }, body: Buffer.from(uploadChunk), signal: AbortSignal.timeout(120_000) });
        if (!response.ok) throw new ProviderOperationError(`TIKTOK_UPLOAD_HTTP_${response.status}`, "TikTok rejected a video upload chunk", response.status === 429 || response.status >= 500, true, { operation: "FILE_UPLOAD_CHUNK", httpStatus: response.status, chunkIndex: index + 1, chunkCount: count, chunkBytes: uploadChunk.byteLength, stage: "UPLOAD" });
      }
    } catch (error) {
      if (error instanceof ProviderOperationError) throw error;
      throw new ProviderOperationError("TIKTOK_UPLOAD_UNCERTAIN", "TikTok may have received the video; check publish status before retrying", false, true);
    }
    return { status: "AWAITING_CONFIRMATION", externalMediaId: publishId, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 30_000), platformResponse: { publishId } };
  }
  async reconcile(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (!input.externalMediaId) throw new ProviderOperationError("TIKTOK_PUBLISH_ID_MISSING", "TikTok publish ID is missing", false);
    const { body } = await jsonRequest("https://open.tiktokapis.com/v2/post/publish/status/fetch/", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ publish_id: input.externalMediaId }) });
    const data = body.data as Json | undefined;
    const status = data?.status;
    if (typeof status !== "string") throw new ProviderOperationError("TIKTOK_STATUS_MISSING", "TikTok returned no publishing status", true, false, { operation: "/v2/post/publish/status/fetch/", publishId: input.externalMediaId, stage: "RECONCILIATION", responseCode: (body.error as Json | undefined)?.code ?? null });
    if (status === "PUBLISH_COMPLETE") {
      const idsValue = data?.publicaly_available_post_id;
      const postIds = Array.isArray(idsValue) ? idsValue.map((id) => typeof id === "string" ? id : typeof id === "number" && Number.isSafeInteger(id) ? String(id) : undefined).filter((id): id is string => Boolean(id)) : [];
      return { status: "PUBLISHED", ...(postIds[0] ? { externalPostId: postIds[0] } : {}), externalMediaId: input.externalMediaId, linkStatus: "UNAVAILABLE", platformResponse: { status } };
    }
    if (status === "FAILED") {
      const reason = typeof data?.fail_reason === "string" ? data.fail_reason : "TikTok reported that publishing failed";
      const providerError = body.error as Json | undefined;
      throw new ProviderOperationError("TIKTOK_PUBLISH_FAILED", `TikTok failed to publish the video: ${reason}`, false, false, { operation: "/v2/post/publish/status/fetch/", stage: "RECONCILIATION", publishId: input.externalMediaId, status, failReason: reason, ...(typeof providerError?.log_id === "string" ? { providerLogId: providerError.log_id } : {}) });
    }
    if (status === "SEND_TO_USER_INBOX") return { status: "REQUIRES_MANUAL_ACTION", externalMediaId: input.externalMediaId, linkStatus: "PENDING", platformResponse: { status, stage: "USER_ACTION_REQUIRED" } };
    if (!["PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD"].includes(status)) return { status: "REQUIRES_MANUAL_ACTION", externalMediaId: input.externalMediaId, linkStatus: "UNAVAILABLE", platformResponse: { status, stage: "UNRECOGNIZED_TIKTOK_STATUS" } };
    return { status: "AWAITING_CONFIRMATION", externalMediaId: input.externalMediaId, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 45_000), platformResponse: { status } };
  }
}

class YouTubeAdapter implements PlatformAdapter {
  readonly platform: ExternalPlatform = "YOUTUBE";
  private async youtubeError(response: Response, operation: string, videoId?: string, parsedBody?: Json) {
    const body = parsedBody ?? await response.json().catch(() => ({})) as Json;
    const error = body.error as Json | undefined;
    const errors = Array.isArray(error?.errors) ? error.errors as Json[] : [];
    const first = errors[0];
    const reason = typeof first?.reason === "string" ? first.reason : typeof error?.status === "string" ? error.status : "UNKNOWN";
    const message = typeof error?.message === "string" ? error.message.slice(0, 500) : "YouTube returned an error without a message";
    console.error("YouTube API operation failed", { operation, httpStatus: response.status, providerReason: reason, providerMessage: message, youtubeVideoId: videoId ?? null, stage: operation === "videos.insert" ? "UPLOAD" : "RECONCILIATION", quotaScope: reason.toLowerCase().includes("quota") ? "GOOGLE_CLOUD_PROJECT_OR_API_CREDENTIALS" : undefined });
    return new ProviderOperationError(`YOUTUBE_${operation.toUpperCase()}_HTTP_${response.status}`, `YouTube ${operation} failed (${reason}): ${message}`, response.status === 429 || response.status >= 500, false, { operation, httpStatus: response.status, providerReason: reason, providerMessage: message, youtubeVideoId: videoId ?? null, stage: operation === "videos.insert" ? "UPLOAD" : "RECONCILIATION" });
  }
  async publish(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (input.media.length !== 1 || !input.media[0]!.mimeType.startsWith("video/")) throw new ProviderOperationError("YOUTUBE_VIDEO_REQUIRED", "YouTube upload requires exactly one video", false);
    const media = input.media[0]!;
    const bytes = await storageProvider.readObject(media.storageBucket, media.storageKey);
    const title = input.text.split(/\r?\n/)[0]?.trim().slice(0, 100) || "Untitled video";
    const description = input.text.slice(0, 5000);
    let response: Response;
    try {
      response = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", { method: "POST", headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-type": media.mimeType, "x-upload-content-length": String(bytes.byteLength) }, body: JSON.stringify({ snippet: { title, description }, status: { privacyStatus: "public" } }), signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      console.error("YouTube resumable upload initialization failed", { stage: "UPLOAD_INIT", platformAccountId: input.platformAccountId, errorName: cause.name, errorMessage: cause.message, stack: cause.stack });
      throw new ProviderOperationError("YOUTUBE_UPLOAD_INIT_NETWORK_ERROR", "YouTube did not confirm the upload session", true);
    }
    if (!response.ok) throw await this.youtubeError(response, "videos.insert");
    const uploadUrl = response.headers.get("location");
    if (!uploadUrl || new URL(uploadUrl).host !== "www.googleapis.com") throw new ProviderOperationError("YOUTUBE_UPLOAD_URL_INVALID", "YouTube returned an invalid upload URL", false, true);
    try {
      response = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": media.mimeType, "content-length": String(bytes.byteLength) }, body: Buffer.from(bytes), signal: AbortSignal.timeout(180_000) });
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      console.error("YouTube video upload request failed", { stage: "UPLOAD_BYTES", platformAccountId: input.platformAccountId, mediaAssetId: media.id, fileSize: bytes.byteLength, errorName: cause.name, errorMessage: cause.message, stack: cause.stack });
      throw new ProviderOperationError("YOUTUBE_UPLOAD_UNCERTAIN", "YouTube may have received the video; publication status must be reconciled", false, true);
    }
    const body = await response.json().catch(() => ({})) as Json;
    if (!response.ok) throw await this.youtubeError(response, "videos.insert", undefined, body);
    if (typeof body.id !== "string") throw new ProviderOperationError("YOUTUBE_VIDEO_ID_MISSING", "YouTube did not return a video ID", false, true);
    await input.persistExternalMediaId?.(body.id);
    console.info("YouTube accepted video upload; awaiting processing confirmation", { publishingJobId: input.publishingJobId, platformAccountId: input.platformAccountId, youtubeVideoId: body.id, statusCheckInSeconds: 60 });
    return { status: "AWAITING_CONFIRMATION", externalMediaId: body.id, externalPostId: body.id, externalPostUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(body.id)}`, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 60_000), platformResponse: { videoId: body.id } };
  }
  async reconcile(input: ProviderPublishInput): Promise<ProviderPublishResult> {
    if (!input.externalMediaId) throw new ProviderOperationError("YOUTUBE_VIDEO_ID_MISSING", "The YouTube video ID is missing", false);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.search = new URLSearchParams({ part: "status,processingDetails", id: input.externalMediaId }).toString();
    let response: Response;
    try { response = await fetch(url.href, { headers: { authorization: `Bearer ${input.accessToken}`, accept: "application/json" }, signal: AbortSignal.timeout(60_000) }); }
    catch { throw new ProviderOperationError("YOUTUBE_VIDEOS_LIST_NETWORK_ERROR", "YouTube could not confirm the uploaded video's status", true, false, { operation: "videos.list", youtubeVideoId: input.externalMediaId, stage: "RECONCILIATION" }); }
    if (!response.ok) throw await this.youtubeError(response, "videos.list", input.externalMediaId);
    const body = await response.json().catch(() => ({})) as Json;
    const items = body.items as Array<Json> | undefined;
    const video = items?.[0];
    if (!video) throw new ProviderOperationError("YOUTUBE_VIDEO_NOT_FOUND", "YouTube did not return the uploaded video", true);
    const status = video.status as Json | undefined;
    const processing = video.processingDetails as Json | undefined;
    console.info("YouTube video status reconciled", { publishingJobId: input.publishingJobId, platformAccountId: input.platformAccountId, youtubeVideoId: input.externalMediaId, uploadStatus: status?.uploadStatus ?? null, processingStatus: processing?.processingStatus ?? null });
    if (status?.uploadStatus === "processed" || processing?.processingStatus === "succeeded") return { status: "PUBLISHED", externalPostId: input.externalMediaId, externalMediaId: input.externalMediaId, externalPostUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(input.externalMediaId)}`, linkStatus: "AVAILABLE", platformResponse: { uploadStatus: status?.uploadStatus ?? null, processingStatus: processing?.processingStatus ?? null } };
    if (status?.uploadStatus === "failed" || status?.uploadStatus === "rejected") throw new ProviderOperationError("YOUTUBE_PROCESSING_FAILED", "YouTube rejected the uploaded video during processing", false);
    return { status: "AWAITING_CONFIRMATION", externalPostId: input.externalMediaId, externalMediaId: input.externalMediaId, linkStatus: "PENDING", nextStatusCheckAt: new Date(Date.now() + 60_000), platformResponse: { uploadStatus: status?.uploadStatus ?? "uploaded" } };
  }
}

export const socialAdapters: PlatformAdapter[] = [new XAdapter(), new LinkedInAdapter(), new TikTokAdapter(), new YouTubeAdapter()];
