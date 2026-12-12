import Fastify, { LogController, type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import websocket from "@fastify/websocket";
import cookie from "@fastify/cookie";
import { env } from "./config/env.js";
import { prisma } from "./database/prisma.js";
import { redis } from "./database/redis.js";
import { AppError } from "./Utils/errors.js";
import { v1Routes } from "./Routes/v1.routes.js";
import { allowedHttpOrigins } from "./config/http-origins.js";

export async function createApp(): Promise<FastifyInstance> {
  const app = Fastify({
    genReqId: () => randomUUID(),
    logger: {
      level: env.LOG_LEVEL,
      serializers: {
        req(request) {
          const url = request.raw.url ?? "/";
          return {
            method: request.method,
            url: url.split("?")[0] || "/",
            host: request.host ?? "",
          };
        },
      },
      redact: {
        paths: [
          "req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie",
          "req.body.password", "req.body.newPassword", "req.body.currentPassword",
          "req.body.code", "req.body.refreshToken", "*.password", "*.passwordHash",
          "*.token", "*.secret", "*.accessToken", "*.refreshTokenHash", "*.authorizationCode",
          "*.encryptedAuthorizationCode", "*.authorization", "*.providerResponse",
          "*.cardNumber", "*.cvv", "*.pin", "*.rawBody", "req.headers.x-paystack-signature",
        ],
        censor: "[REDACTED]",
      },
    },
    requestIdHeader: "x-request-id",
    logController: new LogController({ requestIdLogLabel: "requestId" }),
  });

  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (request, rawBody, done) => {
    if (request.routeOptions.config.captureRawBody) request.rawBody = Buffer.from(rawBody);
    try {
      done(null, JSON.parse(rawBody.toString("utf8")));
    } catch (error) {
      done(error instanceof Error ? error : new Error("Malformed JSON"));
    }
  });

  await app.register(helmet);
  await app.register(cookie, { secret: env.COOKIE_SECRET });
  await app.register(cors, {
    origin: [...allowedHttpOrigins],
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Authorization",
      "Content-Type",
      "X-Organization-ID",
      "X-Request-ID",
      "Ngrok-Skip-Browser-Warning",
    ],
    exposedHeaders: ["Set-Cookie"],
    credentials:true
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
  });
  await app.register(websocket);
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Postinmore API",
        description: "Versioned API for the Postinmore publishing platform.",
        version: "0.1.0",
      },
      servers: [{ url: env.API_BASE_URL }],
      tags: [{ name: "health", description: "Process and dependency health" }],
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: request.id,
          ...(error.details ? { details: error.details } : {}),
        },
      });
    }

    const errorStatus = typeof error === "object" && error !== null && "statusCode" in error
      ? error.statusCode
      : undefined;
    const statusCode = typeof errorStatus === "number" && errorStatus >= 400 && errorStatus < 500
      ? errorStatus
      : 500;
    if (statusCode === 500) request.log.error({ err: error }, "Unhandled request error");
    else request.log.debug({ statusCode, code: error instanceof Error ? error.name : "RequestError" }, "Request rejected");
    return reply.code(statusCode).send({
      error: {
        code: statusCode === 500 ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST",
        message: statusCode === 500
          ? "An unexpected error occurred"
          : error instanceof Error ? error.message : "The request could not be processed",
        requestId: request.id,
      },
    });
  });

  app.get("/health/live", {
    schema: {
      tags: ["health"],
      summary: "Process liveness",
      response: { 200: { type: "object", properties: { status: { type: "string" } } } },
    },
  }, async () => ({ status: "ok" }));

  app.get("/health/cron", async (_request, reply) => {
  return reply
    .code(204)
    .header("Cache-Control", "no-store")
    .send();
});

  app.get("/health/ready", {
    schema: {
      tags: ["health"],
      summary: "Dependency readiness",
      response: {
        200: {
          type: "object",
          properties: {
            status: { type: "string" },
            dependencies: {
              type: "object",
              properties: { postgres: { type: "string" }, redis: { type: "string" } },
            },
          },
        },
        503: { type: "object", properties: { status: { type: "string" } } },
      },
    },
  }, async (_request, reply) => {
    const results = await Promise.allSettled([
      prisma.$queryRaw`SELECT 1`,
      redis.ping(),
    ]);
    const postgresReady = results[0]?.status === "fulfilled";
    const redisReady = results[1]?.status === "fulfilled";

    if (!postgresReady || !redisReady) {
      app.log.warn({ postgresReady, redisReady }, "Readiness check failed");
      return reply.code(503).send({ status: "not_ready" });
    }

    return { status: "ok", dependencies: { postgres: "ok", redis: "ok" } };
  });

  await app.register(v1Routes, { prefix: "/v1" });
  await app.register(v1Routes, { prefix: "/api/v1" });

  app.addHook("onClose", async () => {
    await Promise.allSettled([
      prisma.$disconnect(),
      redis.status === "ready" ? redis.quit() : Promise.resolve(redis.disconnect()),
    ]);
  });

  return app;
}
