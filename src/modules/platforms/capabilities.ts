import type { ExternalPlatform, PlatformAccount } from "../../generated/prisma/client.js";
import { CHANNEL_PUBLISHING_SCOPES } from "./channel-scopes.js";

export interface PlatformCapabilities {
  supportsText: boolean;
  supportsImages: boolean;
  supportsVideos: boolean;
  supportsDocuments: boolean;
  supportsCarousels: boolean;
  supportsStories: boolean;
  supportsNativeScheduling: boolean;
  supportsMediaUrlUpload: boolean;
  supportsDirectMediaUpload: boolean;
  supportsPostPermalink: boolean;
  supportsPostStatusLookup: boolean;
  adapterImplemented: boolean;
  connected: boolean;
  connectionState: "NOT_CONNECTED" | "READY" | "REAUTHORIZATION_REQUIRED" | "PERMISSIONS_REQUIRED";
  requiredScopes: string[];
  missingScopes: string[];
}

const capabilityTable: Record<ExternalPlatform, Omit<PlatformCapabilities, "connected" | "connectionState" | "requiredScopes" | "missingScopes">> = {
  FACEBOOK: { supportsText: true, supportsImages: true, supportsVideos: true, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: true, supportsDirectMediaUpload: false, supportsPostPermalink: true, supportsPostStatusLookup: true, adapterImplemented: true },
  INSTAGRAM: { supportsText: false, supportsImages: true, supportsVideos: true, supportsDocuments: false, supportsCarousels: true, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: true, supportsDirectMediaUpload: false, supportsPostPermalink: true, supportsPostStatusLookup: true, adapterImplemented: true },
  TIKTOK: { supportsText: false, supportsImages: false, supportsVideos: true, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: true, supportsPostPermalink: false, supportsPostStatusLookup: true, adapterImplemented: true },
  X: { supportsText: true, supportsImages: true, supportsVideos: true, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: true, supportsPostPermalink: true, supportsPostStatusLookup: true, adapterImplemented: true },
  LINKEDIN: { supportsText: true, supportsImages: true, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: true, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: true },
  YOUTUBE: { supportsText: false, supportsImages: false, supportsVideos: true, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: true, supportsPostPermalink: false, supportsPostStatusLookup: true, adapterImplemented: true },
  THREADS: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  PINTEREST: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  BLUESKY: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  MASTODON: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  TUMBLR: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  VK: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  ODNOKLASSNIKI: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  WECHAT: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  DOUYIN: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  WHATSAPP: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  TELEGRAM: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  DISCORD: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  LINE: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  KAKAOTALK: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  ZALO: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  REDDIT: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  WORDPRESS: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  GHOST: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  DEV_COMMUNITY: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  MEDIUM: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  SUBSTACK: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
  NAVER_CAFE: { supportsText: false, supportsImages: false, supportsVideos: false, supportsDocuments: false, supportsCarousels: false, supportsStories: false, supportsNativeScheduling: false, supportsMediaUrlUpload: false, supportsDirectMediaUpload: false, supportsPostPermalink: false, supportsPostStatusLookup: false, adapterImplemented: false },
};

const requiredScopes: Partial<Record<ExternalPlatform, readonly string[]>> = CHANNEL_PUBLISHING_SCOPES;

export function getPlatformCapabilities(account: Pick<PlatformAccount, "platform" | "status" | "connectionMode" | "encryptedAccessToken" | "encryptedRefreshToken" | "tokenExpiresAt" | "grantedScopes" | "provider" | "providerAccountId">): PlatformCapabilities {
  const base = capabilityTable[account.platform];
  if (account.provider === "POST_FOR_ME") {
    const connected = account.status === "ACTIVE" && Boolean(account.providerAccountId);
    return { ...base, connected, connectionState: connected ? "READY" : "REAUTHORIZATION_REQUIRED", requiredScopes: [], missingScopes: [] };
  }
  if (account.platform === "FACEBOOK" || account.platform === "INSTAGRAM") {
    return { ...base, connected: false, connectionState: "NOT_CONNECTED", requiredScopes: [], missingScopes: [] };
  }
  const required = [...(requiredScopes[account.platform] ?? [])];
  const missing = required.filter((scope) => !account.grantedScopes.includes(scope));
  const expiryMissing = account.tokenExpiresAt !== null && account.tokenExpiresAt <= new Date() && !account.encryptedRefreshToken;
  const connected = account.status === "ACTIVE" && Boolean(account.encryptedAccessToken) && !expiryMissing && missing.length === 0;
  const connectionState = !account.encryptedAccessToken ? "NOT_CONNECTED"
    : expiryMissing ? "REAUTHORIZATION_REQUIRED"
      : missing.length ? "PERMISSIONS_REQUIRED"
        : "READY";
  return { ...base, connected, connectionState, requiredScopes: required, missingScopes: missing };
}

export function getUnconnectedCapabilities(platform: ExternalPlatform): PlatformCapabilities {
  const base = capabilityTable[platform];
  const required = [...(requiredScopes[platform] ?? [])];
  return { ...base, connected: false, connectionState: "NOT_CONNECTED", requiredScopes: required, missingScopes: required };
}
