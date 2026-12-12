import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../database/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../Utils/errors.js";
import { createUserNotifications, publishRealtimeEvent } from "../modules/notifications/notification.service.js";

const payloadSchema = z.object({
  client_key: z.string(),
  event: z.string(),
  create_time: z.coerce.number().int().positive(),
  user_openid: z.string(),
  content: z.string(),
}).passthrough();

function verifySignature(rawBody: Buffer, signature: string | undefined) {
  if (!env.TIKTOK_CLIENT_SECRET || !signature) return false;
  const values = Object.fromEntries(signature.split(",").map((part) => {
    const [name, ...rest] = part.trim().split("=");
    return [name ?? "", rest.join("=")];
  }));
  const timestamp = values.t;
  const received = values.s;
  if (!timestamp || !received || !/^\d+$/.test(timestamp) || !/^[a-f\d]{64}$/i.test(received)) return false;
  const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
  // TikTok may redeliver webhooks for up to 72 hours; the signed timestamp bounds replay to that window.
  if (ageSeconds > 72 * 60 * 60) return false;
  const expected = createHmac("sha256", env.TIKTOK_CLIENT_SECRET).update(`${timestamp}.${rawBody.toString("utf8")}`).digest();
  const actual = Buffer.from(received, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function getString(value: unknown) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

async function refreshContentStatus(contentId: string, organizationId: string) {
  const jobs = await prisma.publishingJob.findMany({ where: { contentId, organizationId }, select: { status: true, publishedAt: true } });
  if (!jobs.length) return;
  const complete = jobs.every((job) => ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"].includes(job.status));
  const published = jobs.filter((job) => job.status === "PUBLISHED").length;
  const status = !complete
    ? jobs.some((job) => ["PROCESSING", "AWAITING_CONFIRMATION"].includes(job.status)) ? "PUBLISHING" : "SCHEDULED"
    : published === jobs.length ? "PUBLISHED" : published ? "PARTIALLY_PUBLISHED" : "FAILED";
  await prisma.content.update({ where: { id: contentId }, data: { status, ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
  await publishRealtimeEvent(organizationId, "content.status.changed", { contentId, status });
}

export async function tiktokWebhookController(request: FastifyRequest, reply: FastifyReply) {
  const rawBody = request.rawBody;
  if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) throw new AppError(503, "TIKTOK_WEBHOOK_NOT_CONFIGURED", "TikTok webhook verification is not configured");
  if (!rawBody) throw new AppError(400, "INVALID_WEBHOOK_REQUEST", "The TikTok webhook request body is missing");
  const signature = request.headers["tiktok-signature"];
  if (typeof signature !== "string" || !verifySignature(rawBody, signature)) throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "The TikTok webhook signature is invalid or expired");

  const parsed = payloadSchema.safeParse(request.body);
  if (!parsed.success || parsed.data.client_key !== env.TIKTOK_CLIENT_KEY) throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The TikTok webhook payload is invalid");
  if (!["post.publish.failed", "post.publish.complete", "post.publish.publicly_available"].includes(parsed.data.event)) {
    return reply.code(200).send({ received: true, ignored: true });
  }
  let content: Record<string, unknown>;
  try {
    const value = JSON.parse(parsed.data.content) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    content = value as Record<string, unknown>;
  } catch {
    throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The TikTok webhook content is invalid");
  }
  const publishId = getString(content.publish_id);
  if (!publishId) throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The TikTok webhook publish ID is missing");

  const jobs = await prisma.publishingJob.findMany({
    where: {
      externalMediaId: publishId,
      platformAccount: { platform: "TIKTOK", provider: "NATIVE", externalAccountId: parsed.data.user_openid },
    },
    select: { id: true, organizationId: true, contentId: true, requestedById: true },
  });
  const eventTime = new Date(parsed.data.create_time * 1000);
  const failed = parsed.data.event === "post.publish.failed";
  const postId = getString(content.post_id);
  for (const job of jobs) {
    const now = new Date();
    const changed = await prisma.$transaction(async (tx) => {
      const update = await tx.publishingJob.updateMany({
        where: { id: job.id, status: { in: failed ? ["PROCESSING", "AWAITING_CONFIRMATION", "REQUIRES_MANUAL_ACTION"] : ["PROCESSING", "AWAITING_CONFIRMATION", "FAILED", "REQUIRES_MANUAL_ACTION"] } },
        data: failed
          ? { status: "FAILED", errorCode: "TIKTOK_PUBLISH_FAILED", errorMessage: (getString(content.reason) ?? "TikTok reported that publishing failed").slice(0, 2000), completedAt: now, nextStatusCheckAt: null, linkStatus: "UNAVAILABLE" }
          : { status: "PUBLISHED", ...(postId ? { externalPostId: postId } : {}), publishedAt: eventTime, completedAt: now, nextStatusCheckAt: null, errorCode: null, errorMessage: null, linkStatus: "UNAVAILABLE" },
      });
      if (update.count) await tx.auditLog.create({ data: {
        organizationId: job.organizationId,
        action: failed ? "CONTENT_DESTINATION_FAILED" : "CONTENT_DESTINATION_PUBLISHED",
        resourceType: "PublishingJob",
        resourceId: job.id,
        metadata: { provider: "TIKTOK", event: parsed.data.event, publishId, postId: postId ?? null },
      } });
      return update.count;
    });
    if (changed) {
      const status = failed ? "FAILED" : "PUBLISHED";
      await publishRealtimeEvent(job.organizationId, "publishing.destination.status.changed", { id: job.id, contentId: job.contentId, status, platform: "TIKTOK", externalMediaId: publishId, externalPostId: postId ?? null, errorCode: failed ? "TIKTOK_PUBLISH_FAILED" : null });
      await createUserNotifications({
        organizationId: job.organizationId,
        userIds: [job.requestedById],
        type: failed ? "PUBLISH_FAILED" : "PUBLISH_SUCCEEDED",
        title: failed ? "TikTok post failed" : "TikTok post published",
        body: failed ? (getString(content.reason) ?? "TikTok reported that publishing failed").slice(0, 850) : "TikTok confirmed the post was published.",
        resourceType: "PublishingJob",
        resourceId: job.id,
        data: { jobId: job.id, contentId: job.contentId, platform: "TIKTOK", publishId, ...(postId ? { postId } : {}) },
      });
      await refreshContentStatus(job.contentId, job.organizationId);
    }
  }
  return reply.code(200).send({ received: true, matchedJobs: jobs.length });
}
