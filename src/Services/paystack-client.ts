import { env } from "../config/env.js";

type PaystackResponse<T> = { status: boolean; message: string; data?: T };

function isPaystackResponse<T>(value: unknown): value is PaystackResponse<T> {
  return typeof value === "object"
    && value !== null
    && "status" in value
    && typeof value.status === "boolean"
    && "message" in value
    && typeof value.message === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class PaystackApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly outcomeUnknown: boolean,
  ) {
    super(message);
    this.name = "PaystackApiError";
  }
}

export class PaystackTransportError extends Error {
  constructor(cause: unknown) {
    super("Paystack request outcome is unknown", { cause });
    this.name = "PaystackTransportError";
  }
}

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
    let response: Response;
    try {
      response = await fetch(`${env.PAYSTACK_BASE_URL.replace(/\/$/, "")}${path}`, init);
    } catch (error) {
      throw new PaystackTransportError(error);
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch {
      throw new PaystackApiError(
        "Paystack returned an unreadable response",
        response.status,
        response.status >= 500 || method === "POST",
      );
    }
    if (!isPaystackResponse<T>(responseBody)) {
      throw new PaystackApiError("Paystack returned an invalid response", response.status, method === "POST");
    }
    const payload = responseBody;
    if (!response.ok || !payload.status) {
      const message = payload.message || response.statusText;
      console.error(`[Paystack request] ${method} ${new URL(path, env.PAYSTACK_BASE_URL).pathname} failed: HTTP ${response.status}; status=${payload.status}; message=${message}`);
      throw new PaystackApiError(
        `Paystack request rejected (HTTP ${response.status} ${method} ${new URL(path, env.PAYSTACK_BASE_URL).pathname}): ${message}`,
        response.status,
        response.status >= 500,
      );
    }
    if (!("data" in payload)) {
      throw new PaystackApiError("Paystack returned a response without data", response.status, method === "POST");
    }
    return payload.data;
  }

  initializeTransaction(input: {
    email: string;
    amount: number;
    currency: "USD" | "NGN";
    reference: string;
    plan?: string;
    callbackUrl: string;
  }) {
    return this.request<unknown>("POST", "/transaction/initialize", {
      email: input.email,
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
      ...(input.plan ? { plan: input.plan } : {}),
      callback_url: input.callbackUrl,
    }).then((data) => {
      if (
        !isRecord(data)
        || typeof data.authorization_url !== "string"
        || typeof data.access_code !== "string"
        || typeof data.reference !== "string"
      ) {
        throw new PaystackApiError("Paystack returned an invalid checkout response", 200, true);
      }
      return {
        authorization_url: data.authorization_url,
        access_code: data.access_code,
        reference: data.reference,
      };
    });
  }

  verifyTransaction(reference: string) {
    return this.request<unknown>("GET", `/transaction/verify/${encodeURIComponent(reference)}`).then((data) => {
      if (!isRecord(data)) throw new PaystackApiError("Paystack returned an invalid verification response", 200, false);
      return data;
    });
  }

  createCustomer(input: { email: string; first_name: string }) {
    return this.request<{ customer_code: string; id: number }>("POST", "/customer", input);
  }

  fetchPlan(idOrCode: string) {
    return this.request<unknown>("GET", `/plan/${encodeURIComponent(idOrCode)}`).then((data) => {
      if (
        !isRecord(data)
        || typeof data.plan_code !== "string"
        || typeof data.name !== "string"
        || typeof data.interval !== "string"
        || typeof data.amount !== "number"
        || typeof data.currency !== "string"
      ) {
        throw new PaystackApiError("Paystack returned an invalid plan response", 200, false);
      }
      return {
        plan_code: data.plan_code,
        name: data.name,
        interval: data.interval,
        amount: data.amount,
        currency: data.currency,
      };
    });
  }

  createPlan(input: {
    name: string;
    interval: "monthly" | "biannually" | "annually";
    amount: number;
    currency: "USD" | "NGN";
  }) {
    return this.request<unknown>("POST", "/plan", input).then((data) => {
      if (
        !isRecord(data)
        || typeof data.plan_code !== "string"
        || typeof data.name !== "string"
        || typeof data.interval !== "string"
        || typeof data.amount !== "number"
        || typeof data.currency !== "string"
      ) {
        throw new PaystackApiError("Paystack returned an invalid plan creation response", 200, true);
      }
      return {
        plan_code: data.plan_code,
        name: data.name,
        interval: data.interval,
        amount: data.amount,
        currency: data.currency,
      };
    });
  }

  disableSubscription(input: { code: string; token: string }) {
    return this.request<Record<string, unknown>>("POST", "/subscription/disable", input);
  }
}
