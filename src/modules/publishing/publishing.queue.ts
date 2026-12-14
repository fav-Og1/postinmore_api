import { randomUUID } from "node:crypto";
import { Queue, Worker, UnrecoverableError } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../../config/env.js";
import { Prisma } from "../../generated/prisma/client.js";
import { processPublishingJob, reconcilePublishingJobs } from "./publishing.service.js";

const queueName = "content-publishing";
function connection() { return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: true }); }
export const publishingQueue = new Queue<{ publishingJobId?: string }>(queueName, { connection: connection(), defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 2_000, removeOnFail: false } });
export async function enqueuePublishing(publishingJobId: string, runAt = new Date()) {
  // A completed BullMQ job remains stored; reusing a fixed jobId then blocks
  // later status-check/retry enqueues for the same publishing job.
  const queueJobId = `publishing-${publishingJobId}-${runAt.getTime()}-${randomUUID()}`;
  await publishingQueue.add("publish", { publishingJobId }, { jobId: queueJobId, delay: Math.max(0, runAt.getTime() - Date.now()) });
}
export async function startPublishingWorker() {
  await publishingQueue.upsertJobScheduler("publishing-reconciliation", { every: 60_000 }, { name: "reconcile", data: {} });
  const worker = new Worker<{ publishingJobId?: string }>(queueName, async (job) => {
    if (job.name === "reconcile") { await reconcilePublishingJobs(); return; }
    if (!job.data.publishingJobId) throw new UnrecoverableError("Publishing job identifier is missing");
    await processPublishingJob(job.data.publishingJobId);
  }, { connection: connection(), concurrency: 4 });
  worker.on("failed", (job, error) => console.error("Publishing queue job failed", {
    queueJobName: job?.name ?? "unknown",
    queueJobId: job?.id ?? null,
    publishingJobId: job?.data.publishingJobId ?? null,
    errorName: error.name,
    errorMessage: error instanceof Prisma.PrismaClientKnownRequestError ? "Database request failed" : error.message,
    ...(error instanceof Prisma.PrismaClientKnownRequestError ? { prismaCode: error.code } : {}),
  }));
  return worker;
}
