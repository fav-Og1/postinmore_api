import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Prisma } from "../generated/prisma/client.js";
import { z } from "zod";
import { prisma } from "../database/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../Utils/errors.js";
import { createUserNotifications } from "../modules/notifications/notification.service.js";

const payloadSchema = z.object({
  event: z.enum(["post.published", "post.error", "post.deleted"]),
  timestamp: z.string().datetime({ offset: true }),
  data: z.record(z.string(), z.unknown()),
}).passthrough();

function verifySignature(rawBody: Buffer, signature: string | undefined) {
  if (!env.OUTSTAND_WEBHOOK_SECRET || !signature) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", env.OUTSTAND_WEBHOOK_SECRET).update(rawBody).digest("hex")}`);
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function strings(value: unknown) { return typeof value === "string" ? value : undefined; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

async function applyAccountResult(postId: string, accountId: string, network: string, status: "PUBLISHED" | "FAILED", details: Record<string, unknown>, eventTime: Date) {
  const jobs = await prisma.publishingJob.findMany({
    where: {
      providerPostId: postId,
      status: { in: ["PROCESSING", "AWAITING_CONFIRMATION"] },
      platformAccount: { provider: "OUTSTAND", outstandAccountId: accountId, platform: network.toUpperCase() as "FACEBOOK" | "INSTAGRAM" },
    },
    select: { id: true, organizationId: true, contentId: true, requestedById: true },
  });
  for (const job of jobs) {
    const platformPostId = strings(details.platformPostId);
    const publishedUrl = strings(details.platformPostUrl);
    const changedCount = await prisma.$transaction(async (tx) => {
      const changed = await tx.publishingJob.updateMany({
        where: { id: job.id, organizationId: job.organizationId, status: { in: ["PROCESSING", "AWAITING_CONFIRMATION"] } },
        data: {
          status,
          ...(status === "PUBLISHED" ? { ...(platformPostId ? { externalPostId: platformPostId } : {}), ...(publishedUrl ? { externalPostUrl: publishedUrl } : {}), publishedAt: eventTime, completedAt: eventTime, linkStatus: publishedUrl ? "AVAILABLE" as const : "UNAVAILABLE" as const, errorCode: null, errorMessage: null } : { errorCode: "OUTSTAND_DESTINATION_FAILED", errorMessage: (strings(details.error) ?? "Outstand could not publish this destination").slice(0, 2000), completedAt: eventTime }),
          nextStatusCheckAt: null,
        },
      });
      if (changed.count) await tx.auditLog.create({ data: { organizationId: job.organizationId, action: status === "PUBLISHED" ? "CONTENT_DESTINATION_PUBLISHED" : "CONTENT_DESTINATION_FAILED", resourceType: "PublishingJob", resourceId: job.id, metadata: { provider: "OUTSTAND", providerPostId: postId, outstandAccountId: accountId, platformPostId: platformPostId ?? null } } });
      return changed.count;
    });
    if (changedCount) await createUserNotifications({ organizationId: job.organizationId, userIds: [job.requestedById], type: status === "PUBLISHED" ? "PUBLISH_SUCCEEDED" : "PUBLISH_FAILED", title: status === "PUBLISHED" ? "Post published" : "Post failed", body: status === "PUBLISHED" ? "Your social destination published successfully." : (strings(details.error) ?? "Outstand could not publish this destination").slice(0, 850), resourceType: "PublishingJob", resourceId: job.id, data: { jobId: job.id, contentId: job.contentId, platformPostId: platformPostId ?? null, provider: "OUTSTAND" } });
    await refreshContentStatus(job.contentId, job.organizationId);
  }
}

async function refreshContentStatus(contentId: string, organizationId: string) {
  const jobs = await prisma.publishingJob.findMany({ where: { contentId, organizationId }, select: { status: true, publishedAt: true } });
  if (!jobs.length) return;
  const done = jobs.every((job) => ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"].includes(job.status));
  const count = jobs.filter((job) => job.status === "PUBLISHED").length;
  const status = !done ? (jobs.some((job) => ["PROCESSING", "AWAITING_CONFIRMATION"].includes(job.status)) ? "PUBLISHING" : "SCHEDULED") : count === jobs.length ? "PUBLISHED" : count ? "PARTIALLY_PUBLISHED" : "FAILED";
  await prisma.content.update({ where: { id: contentId }, data: { status, ...(status === "PUBLISHED" ? { publishedAt: new Date() } : {}) } });
}

export async function outstandWebhookController(request: FastifyRequest, reply: FastifyReply) {
  const rawBody = request.rawBody;
  const signature = request.headers["x-outstand-signature"];
  if (!rawBody || typeof signature !== "string") throw new AppError(400, "INVALID_WEBHOOK_REQUEST", "The Outstand webhook request is incomplete");
  if (!verifySignature(rawBody, signature)) throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "The Outstand webhook signature is invalid");
  const parsed = payloadSchema.safeParse(request.body);
  if (!parsed.success) throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The Outstand webhook payload is invalid");
  const payload = parsed.data;
  const postId = strings(payload.data.postId);
  if (!postId) throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The Outstand webhook post identifier is missing");
  const bodyDigest = createHash("sha256").update(rawBody).digest("hex");
  let existingReceipt = false;
  try {
    await prisma.outstandWebhookReceipt.create({ data: { bodyDigest, event: payload.event } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const receipt = await prisma.outstandWebhookReceipt.findUnique({ where: { bodyDigest }, select: { processedAt: true } });
      if (receipt?.processedAt) return reply.code(200).send({ received: true, duplicate: true });
      existingReceipt = true;
    }
    else throw error;
  }
  const eventTime = new Date(payload.timestamp);
  if (payload.event === "post.published" || payload.event === "post.error") {
    const accounts = Array.isArray(payload.data.socialAccounts) ? payload.data.socialAccounts.filter(isRecord) : [];
    for (const account of accounts) {
      const id = strings(account.accountId) ?? strings(account.id);
      const network = strings(account.network);
      if (!id || !network || !["facebook", "instagram"].includes(network)) continue;
      const failed = payload.event === "post.error" || Boolean(account.error);
      await applyAccountResult(postId, id, network, failed ? "FAILED" : "PUBLISHED", account, eventTime);
    }
  }
  if (existingReceipt) await prisma.outstandWebhookReceipt.updateMany({ where: { bodyDigest, processedAt: null }, data: { processedAt: new Date() } });
  else await prisma.outstandWebhookReceipt.update({ where: { bodyDigest }, data: { processedAt: new Date() } });
  return reply.code(200).send({ received: true });
}
