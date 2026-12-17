import { Queue, Worker, UnrecoverableError } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../../config/env.js";

type MediaJob = { assetId?: string; organizationId?: string };
const queueName = "media-processing";
function connection() {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: true });
}

export const mediaQueue = new Queue<MediaJob>(queueName, {
  connection: connection(),
  defaultJobOptions: {
    attempts: 4,
    backoff: { type: "exponential", delay: 2_000 },
    removeOnComplete: 1_000,
    removeOnFail: false,
  },
});

export async function enqueueMediaProcessing(assetId: string, organizationId: string) {
  await mediaQueue.add("process", { assetId, organizationId });
}

export async function enqueueMediaDeletion(assetId: string, organizationId: string) {
  await mediaQueue.add("delete", { assetId, organizationId }, { jobId: `delete-${assetId}` });
}

export async function startMediaWorker() {
  await mediaQueue.upsertJobScheduler("cleanup-expired-media-uploads", { every: 5 * 60 * 1000 }, { name: "cleanup-expired", data: {} });
  const worker = new Worker<MediaJob>(queueName, async (job) => {
    try {
      const service = await import("./media.service.js");
      if (job.name === "cleanup-expired") {
        await service.cleanupExpiredMediaUploads();
        return;
      }
      if (!job.data.assetId || !job.data.organizationId) throw new UnrecoverableError("Media job is missing its tenant resource identifiers");
      if (job.name === "delete") await service.deleteMediaAsset(job.data.assetId, job.data.organizationId);
      else await service.processMediaAsset(job.data.assetId, job.data.organizationId);
    } catch (error) {
      if (error instanceof Error && "permanent" in error && error.permanent === true) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  }, { connection: connection(), concurrency: env.MEDIA_WORKER_CONCURRENCY });
  worker.on("failed", (job, error) => {
    const prismaCode = "code" in error ? String(error.code) : undefined;
    console.error("Media job failed", {
      jobName: job?.name ?? null,
      jobId: job?.id ?? null,
      assetId: job?.data.assetId ?? null,
      code: error.name,
      ...(prismaCode ? { prismaCode } : {}),
      message: error.message,
    });
  });
  return worker;
}
