import { z } from "zod";
import { env } from "../../config/env.js";
import { ProviderOperationError } from "./provider.contract.js";

const recordSchema = z.record(z.string(), z.unknown());

export class OutstandClient {
  private get baseUrl() {
    return env.OUTSTAND_API_BASE_URL.replace(/\/$/, "");
  }

  private assertConfigured() {
    if (!env.OUTSTAND_ENABLED || !env.OUTSTAND_API_KEY) {
      throw new ProviderOperationError("OUTSTAND_NOT_CONFIGURED", "The configured social provider is unavailable", false);
    }
  }

  async request(path: string, init: RequestInit = {}, isWrite = false): Promise<Record<string, unknown>> {
    this.assertConfigured();
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${env.OUTSTAND_API_KEY}`,
          accept: "application/json",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ProviderOperationError("OUTSTAND_NETWORK_ERROR", "Outstand did not return a confirmed response", true, isWrite);
    }
    const json = await response.json().catch(() => null);
    const parsed = recordSchema.safeParse(json);
    if (!parsed.success) throw new ProviderOperationError("OUTSTAND_RESPONSE_INVALID", "Outstand returned an invalid response", response.status >= 500, isWrite && response.status >= 500, { httpStatus: response.status });
    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      throw new ProviderOperationError(`OUTSTAND_HTTP_${response.status}`, "Outstand rejected the request", retryable, isWrite && response.status >= 500, { httpStatus: response.status });
    }
    return parsed.data;
  }

  createPost(payload: Record<string, unknown>) {
    return this.request("/v1/posts", { method: "POST", body: JSON.stringify(payload) }, true);
  }

  getPost(postId: string) {
    return this.request(`/v1/posts/${encodeURIComponent(postId)}`);
  }

  async deleteSocialAccount(accountId: string) {
    try {
      return await this.request(`/v1/social-accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" }, true);
    } catch (error) {
      if (error instanceof ProviderOperationError && error.code === "OUTSTAND_HTTP_404") return { success: true, alreadyRemoved: true };
      throw error;
    }
  }

  async getAuthorizationUrl(network: "facebook" | "instagram", redirectUri: string, tenantId: string) {
    const result = await this.request(`/v1/social-networks/${network}/auth-url`, {
      method: "POST",
      body: JSON.stringify({ redirect_uri: redirectUri, tenant_id: tenantId, force_account_selection: true }),
    }, true);
    const data = typeof result.data === "object" && result.data !== null ? result.data as Record<string, unknown> : null;
    if (result.success !== true || typeof data?.auth_url !== "string") {
      throw new ProviderOperationError("OUTSTAND_AUTH_URL_INVALID", "Outstand did not return a valid authorization URL", false);
    }
    return data.auth_url;
  }

  getPendingFacebookPages(sessionToken: string) {
    return this.request(`/v1/social-accounts/pending/${encodeURIComponent(sessionToken)}`);
  }

  finalizeFacebookConnection(sessionToken: string, selectedPageIds: string[]) {
    return this.request(`/v1/social-accounts/pending/${encodeURIComponent(sessionToken)}/finalize`, {
      method: "POST",
      body: JSON.stringify({ selectedPageIds }),
    }, true);
  }

  async listSocialAccounts(tenantId: string, network?: "facebook" | "instagram") {
    const output: Record<string, unknown>[] = [];
    const limit = 100;
    for (let offset = 0; offset < 10_000; offset += limit) {
      const url = new URL(`${this.baseUrl}/v1/social-accounts`);
      url.searchParams.set("tenantId", tenantId);
      url.searchParams.set("limit", String(limit));
      url.searchParams.set("offset", String(offset));
      if (network) url.searchParams.set("network", network);
      const result = await this.request(`${url.pathname}${url.search}`);
      if (!Array.isArray(result.data)) throw new ProviderOperationError("OUTSTAND_ACCOUNTS_INVALID", "Outstand returned an invalid account list", false);
      for (const item of result.data) {
        const account = recordSchema.safeParse(item);
        if (!account.success) throw new ProviderOperationError("OUTSTAND_ACCOUNT_INVALID", "Outstand returned an invalid account", false);
        output.push(account.data);
      }
      if (result.data.length < limit || (typeof result.total === "number" && output.length >= result.total)) return output;
    }
    throw new ProviderOperationError("OUTSTAND_ACCOUNTS_LIMIT_EXCEEDED", "The Outstand account list exceeds the supported pagination limit", false);
  }
}

export const outstandClient = new OutstandClient();
