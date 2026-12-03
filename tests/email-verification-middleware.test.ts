import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  authenticate: vi.fn(),
}));

vi.mock("../src/database/prisma.js", () => ({
  prisma: { user: { findUnique: mocks.findUser } },
}));
vi.mock("../src/modules/identity/token.service.js", () => ({
  authenticateAccessToken: mocks.authenticate,
}));

import { requireVerifiedEmail } from "../src/Middlewares/authenticate.js";

describe("verified-email middleware", () => {
  beforeEach(() => {
    mocks.authenticate.mockResolvedValue({ userId: "user-1", sessionId: "session-1" });
  });

  it("rejects authenticated users without a verified email", async () => {
    mocks.findUser.mockResolvedValue({ emailVerifiedAt: null });
    const app = Fastify();
    app.get("/protected", { preHandler: requireVerifiedEmail }, async () => ({ ok: true }));

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: { authorization: "Bearer token" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
    await app.close();
  });

  it("allows authenticated users with verified email", async () => {
    mocks.findUser.mockResolvedValue({ emailVerifiedAt: new Date() });
    const app = Fastify();
    app.get("/protected", { preHandler: requireVerifiedEmail }, async () => ({ ok: true }));

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: { authorization: "Bearer token" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    await app.close();
  });
});
