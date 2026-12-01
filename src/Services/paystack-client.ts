import { env } from "../config/env.js";

type PaystackResponse<T> = { status: boolean; message: string; data: T };

export class PaystackClient {
  constructor(private readonly secretKey = env.PAYSTACK_SECRET_KEY) {}

  async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    if (!this.secretKey) throw new Error("PAYSTACK_SECRET_KEY is not configured");
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${this.secretKey}`,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    const response = await fetch(`${env.PAYSTACK_BASE_URL.replace(/\/$/, "")}${path}`, init);
    const payload = await response.json() as PaystackResponse<T>;
    if (!response.ok || !payload.status) {
      throw new Error(`Paystack request failed: ${payload.message || response.statusText}`);
    }
    return payload.data;
  }

  initializeTransaction(input: {
    email: string;
    amount: number;
    currency: "USD" | "NGN";
    reference: string;
    plan: string;
    callbackUrl: string;
  }) {
    return this.request<{
      authorization_url: string;
      access_code: string;
      reference: string;
    }>("POST", "/transaction/initialize", {
      email: input.email,
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
      plan: input.plan,
      callback_url: input.callbackUrl,
    });
  }

  verifyTransaction(reference: string) {
    return this.request<Record<string, unknown>>("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
  }

  createCustomer(input: { email: string; first_name: string }) {
    return this.request<{ customer_code: string; id: number }>("POST", "/customer", input);
  }
}
