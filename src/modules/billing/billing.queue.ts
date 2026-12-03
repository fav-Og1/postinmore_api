import { Queue, UnrecoverableError, Worker } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../../config/env.js";
import {
  processBillingWebhookEvent,
  reconcileLocalBillingLifecycle,
} from "./billing.service.js";
import { AppError } from "../../Utils/errors.js";

const queueName = "billing-webhook-events";
const lifecycleQueueName = "billing-lifecycle";

function createQueueConnection() {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  });
}

export const billingWebhookQueue = new Queue<{ eventId: string }>(queueName, {
  connection: createQueueConnection(),
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: 1_000,
    removeOnFail: false,
  },
});

export const billingLifecycleQueue = new Queue(lifecycleQueueName, { connection: createQueueConnection() });

export async function enqueueBillingWebhook(eventId: string): Promise<void> {
  const existingJob = await billingWebhookQueue.getJob(eventId);
  if (existingJob) {
    if (await existingJob.getState() === "failed") await existingJob.retry("failed");
    return;
  }
  await billingWebhookQueue.add("process", { eventId }, { jobId: eventId });
}

export function startBillingWebhookWorker(): Worker<{ eventId: string }> {
  const worker = new Worker<{ eventId: string }>(
    queueName,
    async (job) => {
      try {
        await processBillingWebhookEvent(job.data.eventId);
      } catch (error) {
        // Retrying a definitive data/authorization conflict cannot make it succeed.
        // Leave transient provider and database errors retryable.
        if (error instanceof AppError && error.statusCode < 500) {
          throw new UnrecoverableError(`${error.code}: ${error.message}`);
        }
        throw error;
      }
    },
    { connection: createQueueConnection(), concurrency: 5 },
  );
  worker.on("failed", (job, error) => {
    if (job) {
      console.error("Billing webhook job failed", {
        eventId: job.data.eventId,
        error: error instanceof Error ? error.name : "UnknownError",
        code: error instanceof AppError
          ? error.code
          : error instanceof UnrecoverableError ? error.message.split(":", 1)[0] : undefined,
      });
    }
  });
  return worker;
}

export async function startBillingLifecycleWorker(): Promise<Worker> {
  await billingLifecycleQueue.upsertJobScheduler(
    "reconcile-expired-subscriptions",
    { every: 5 * 60 * 1000 },
    { name: "reconcile-expired-subscriptions", data: {} },
  );
  const worker = new Worker(
    lifecycleQueueName,
    async () => reconcileLocalBillingLifecycle(),
    { connection: createQueueConnection(), concurrency: 1 },
  );
  worker.on("failed", (_job, error) => {
    console.error("Billing lifecycle reconciliation failed", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
  });
  return worker;
}
