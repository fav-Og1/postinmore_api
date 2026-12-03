import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";

describe("API foundation", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it("exposes process liveness", async () => {
    const response = await app.inject({ method: "GET", url: "/health/live" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("exposes the versioned API root", async () => {
    const response = await app.inject({ method: "GET", url: "/v1" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ service: "postinmore-api", version: "v1" });
  });

  it("serves OpenAPI documentation", async () => {
    const response = await app.inject({ method: "GET", url: "/docs/json" });
    expect(response.statusCode).toBe(200);
    expect(response.json().info.title).toBe("Postinmore API");
    expect(response.json().paths["/v1/auth/signup"]).toBeDefined();
    expect(response.json().paths["/v1/organizations/current"]).toBeDefined();
    expect(response.json().paths["/v1/organizations/current/members/{membershipId}/access"]).toBeDefined();
  });

  it("canonicalizes OAuth start to the callback API host before setting state", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/v1/auth/oauth/google/start",
      headers: { host: "localhost:4000" },
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers["set-cookie"]).toBeUndefined();
    const location = response.headers.location;
    expect(location).toBeDefined();
    if (!location) throw new Error("OAuth start redirect is missing");
    const redirectUrl = new URL(location);
    expect(redirectUrl.host).toBe(new URL(env.API_BASE_URL).host);
    expect(redirectUrl.pathname).toBe("/v1/auth/oauth/google/start");
  });

  it("rejects incomplete authentication payloads before touching persistence", async () => {
    const response = await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: "user@example.com" } });
    expect(response.statusCode).toBe(400);
  });

  it("validates organization creation input before touching persistence", async () => {
    const response = await app.inject({ method: "POST", url: "/v1/organizations", payload: {} });
    expect(response.statusCode).toBe(400);
  });
});
