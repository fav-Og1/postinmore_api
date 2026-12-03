export type OAuthProviderSlug = "google" | "facebook" | "tiktok";

export function getOAuthRedirectUri(apiBaseUrl: string, provider: OAuthProviderSlug): string {
  const url = new URL(apiBaseUrl);
  url.pathname = `/v1/auth/oauth/${provider}/callback`;
  url.search = "";
  url.hash = "";
  return url.toString();
}
