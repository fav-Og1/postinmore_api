import { env } from "./env.js";

export type PlatformConnectionSlug = "facebook" | "instagram" | "tiktok" | "youtube" | "linkedin" | "x";
export type PlatformConnectionResult = "connected" | "select" | "denied" | "failed";

export function getPlatformConnectionResultUrl(
  platform: PlatformConnectionSlug,
  status: PlatformConnectionResult,
  error?: string,
  attemptId?: string,
): string {
  const url = new URL("/social-accounts/confirmed", env.APP_BASE_URL);
  url.searchParams.set("provider", platform);
  url.searchParams.set("status", status);
  if (error) url.searchParams.set("error", error.slice(0, 100));
  if (attemptId) url.searchParams.set("attemptId", attemptId);
  return url.href;
}
