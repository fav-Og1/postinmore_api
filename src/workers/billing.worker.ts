import {
  billingLifecycleQueue,
  billingWebhookQueue,
  startBillingLifecycleWorker,
  startBillingWebhookWorker,
} from "../modules/billing/billing.queue.js";
import { prisma } from "../database/prisma.js";

let lifecycleWorker: Awaited<ReturnType<typeof startBillingLifecycleWorker>> | undefined;
let webhookWorker: ReturnType<typeof startBillingWebhookWorker> | undefined;
let shutdownPromise: Promise<void> | undefined;

async function shutdown(signal?: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.info("Billing worker shutting down", { signal: signal ?? "startup-error" });
    const closers: Array<[string, () => Promise<unknown>]> = [
      ...(lifecycleWorker ? [["lifecycle worker", () => lifecycleWorker!.close()] as [string, () => Promise<unknown>]] : []),
      ...(webhookWorker ? [["webhook worker", () => webhookWorker!.close()] as [string, () => Promise<unknown>]] : []),
      ["lifecycle queue", () => billingLifecycleQueue.close()],
      ["webhook queue", () => billingWebhookQueue.close()],
      ["database", () => prisma.$disconnect()],
    ];
    for (const [name, close] of closers) {
      try {
        await close();
      } catch (error) {
        console.error("Billing worker shutdown step failed", { name, error });
        process.exitCode = 1;
      }
    }
  })();
  return shutdownPromise;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  lifecycleWorker = await startBillingLifecycleWorker();
  webhookWorker = startBillingWebhookWorker();
  lifecycleWorker.on("error", (error) => console.error("Billing lifecycle worker error", {
    name: error.name,
    message: error.message,
  }));
  webhookWorker.on("error", (error) => console.error("Billing webhook worker error", {
    name: error.name,
    message: error.message,
  }));
  await Promise.all([lifecycleWorker.waitUntilReady(), webhookWorker.waitUntilReady()]);
  console.info("Billing workers started", { queues: ["billing-lifecycle", "billing-webhook-events"] });
} catch (error) {
  console.error("Billing worker failed to start", { error });
  process.exitCode = 1;
  await shutdown();
}
