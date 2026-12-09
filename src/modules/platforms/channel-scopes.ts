export type ChannelOAuthPlatform = "TIKTOK" | "YOUTUBE" | "LINKEDIN" | "X";

export const CHANNEL_OAUTH_SCOPES: Record<ChannelOAuthPlatform, readonly string[]> = {
  TIKTOK: ["user.info.basic", "video.publish"],
  YOUTUBE: ["openid", "profile", "https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"],
  LINKEDIN: ["openid", "profile", "w_member_social"],
  X: ["users.read", "tweet.write", "tweet.read", "media.write", "offline.access"],
};

export const CHANNEL_PUBLISHING_SCOPES: Partial<Record<ChannelOAuthPlatform, readonly string[]>> = {
  TIKTOK: ["user.info.basic", "video.publish"],
  YOUTUBE: ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"],
  LINKEDIN: ["w_member_social"],
  X: ["users.read", "tweet.write", "tweet.read", "media.write", "offline.access"],
};
