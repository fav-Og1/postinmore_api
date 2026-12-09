import { env } from "./config/env.js";
import { createApp } from "./app.js";
import {
  billingLifecycleQueue,
  billingWebhookQueue,
  startBillingLifecycleWorker,
  startBillingWebhookWorker,
} from "./modules/billing/billing.queue.js";
import { mediaQueue, startMediaWorker } from "./modules/media/media.queue.js";
import { publishingQueue, startPublishingWorker } from "./modules/publishing/publishing.queue.js";

const app = await createApp();
let billingLifecycleWorker: Awaited<ReturnType<typeof startBillingLifecycleWorker>> | undefined;
let billingWebhookWorker: ReturnType<typeof startBillingWebhookWorker> | undefined;
let mediaWorker: Awaited<ReturnType<typeof startMediaWorker>> | undefined;
let publishingWorker: Awaited<ReturnType<typeof startPublishingWorker>> | undefined;
app.addHook("onClose", async () => {
  const closers: Promise<void>[] = [];
  if (billingLifecycleWorker) closers.push(billingLifecycleWorker.close());
  if (billingWebhookWorker) closers.push(billingWebhookWorker.close());
  if (mediaWorker) closers.push(mediaWorker.close());
  if (publishingWorker) closers.push(publishingWorker.close());
  closers.push(billingLifecycleQueue.close(), billingWebhookQueue.close(), mediaQueue.close(), publishingQueue.close());
  await Promise.all(closers);
});

try {
  billingLifecycleWorker = await startBillingLifecycleWorker();
  billingWebhookWorker = startBillingWebhookWorker();
  mediaWorker = await startMediaWorker();
  publishingWorker = await startPublishingWorker();
  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info({ host: env.HOST, port: env.PORT }, "API server started");
} catch (error) {
  app.log.error({ err: error }, "Failed to start API server");
  await app.close();
  process.exitCode = 1;
}

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, "Graceful shutdown requested");
  await app.close();
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
