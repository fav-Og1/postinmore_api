import { env } from "../../config/env.js";
import { ProviderOperationError } from "./provider.contract.js";

type Json = Record<string, unknown>;

export class PostForMeClient {
  private async request(path: string, init: RequestInit = {}): Promise<Json> {
    if (!env.POST_FOR_ME_API_KEY) throw new ProviderOperationError("POST_FOR_ME_NOT_CONFIGURED", "Post for Me is not configured", false);
    let response: Response;
    try {
      response = await fetch(`${env.POST_FOR_ME_API_BASE_URL.replace(/\/$/, "")}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${env.POST_FOR_ME_API_KEY}`, "content-type": "application/json", ...init.headers },
        signal: AbortSignal.timeout(60_000),
      });
    } catch { throw new ProviderOperationError("POST_FOR_ME_NETWORK_ERROR", "Post for Me did not return a confirmed response", true, init.method === "POST"); }
    const body = await response.json().catch(() => ({})) as Json;
    if (!response.ok) throw new ProviderOperationError(`POST_FOR_ME_HTTP_${response.status}`, "Post for Me rejected the request", response.status === 429 || response.status >= 500, init.method === "POST" && response.status >= 500, { httpStatus: response.status, operation: path });
    return body;
  }

  async getAuthorizationUrl(platform: "facebook" | "instagram" | "tiktok", externalId: string) {
    const platformData = platform === "instagram"
      ? { instagram: { connection_type: "facebook" } }
      : platform === "tiktok" ? { tiktok: {} } : undefined;
    const result = await this.request("/v1/social-accounts/auth-url", {
      method: "POST",
      body: JSON.stringify({ platform, external_id: externalId, ...(platformData ? { platform_data: platformData } : {}) }),
    });
    const value = (result.data && typeof result.data === "object" ? result.data : result) as Json;
    if (typeof value.url !== "string" || !value.url.startsWith("https://")) throw new ProviderOperationError("POST_FOR_ME_AUTH_URL_INVALID", "Post for Me did not return a valid authorization URL", false);
    return value.url;
  }

  async createAccountCreatedWebhook(url: string) {
    const result = await this.request("/v1/webhooks", {
      method: "POST",
      body: JSON.stringify({ url, event_types: ["social.account.created"] }),
    });
    const value = (result.data && typeof result.data === "object" ? result.data : result) as Json;
    if (typeof value.secret !== "string" || !value.secret) {
      throw new ProviderOperationError("POST_FOR_ME_WEBHOOK_SECRET_MISSING", "Post for Me did not return a webhook secret", false);
    }
    return { id: typeof value.id === "string" ? value.id : undefined, secret: value.secret };
  }

  async getSocialAccounts(ids: string[]) {
    const params = new URLSearchParams();
    for (const id of ids) params.append("id", id);
    const result = await this.request(`/v1/social-accounts?${params.toString()}`);
    const value = result.data;
    if (!Array.isArray(value)) throw new ProviderOperationError("POST_FOR_ME_ACCOUNTS_INVALID", "Post for Me returned an invalid account list", false);
    return value.filter((row): row is Json => typeof row === "object" && row !== null);
  }

  async createPost(input: { externalId: string; caption: string; accountId: string; media: Array<{ url: string; index: number }> }) {
    const result = await this.request("/v1/social-posts", { method: "POST", body: JSON.stringify({ external_id: input.externalId, caption: input.caption, social_accounts: [input.accountId], media: input.media }) });
    const value = (result.data && typeof result.data === "object" ? result.data : result) as Json;
    if (typeof value.id !== "string") throw new ProviderOperationError("POST_FOR_ME_POST_ID_MISSING", "Post for Me did not return a post identifier", false, true);
    return value;
  }

  async getPost(id: string) {
    const result = await this.request(`/v1/social-posts/${encodeURIComponent(id)}`);
    return (result.data && typeof result.data === "object" ? result.data : result) as Json;
  }

  async getPostResults(postId: string, accountId: string) {
    const params = new URLSearchParams();
    params.append("post_id", postId);
    params.append("social_account_id", accountId);
    const result = await this.request(`/v1/social-post-results?${params.toString()}`);
    if (!Array.isArray(result.data)) throw new ProviderOperationError("POST_FOR_ME_RESULTS_INVALID", "Post for Me returned invalid publishing results", false);
    return result.data.filter((row): row is Json => typeof row === "object" && row !== null);
  }

  async disconnectAccount(id: string) {
    await this.request(`/v1/social-accounts/${encodeURIComponent(id)}/disconnect`, { method: "POST", body: "{}" });
  }
}

export const postForMeClient = new PostForMeClient();
