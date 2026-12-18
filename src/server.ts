import { env } from "./config/env.js";
import { createApp } from "./app.js";
import {
  billingLifecycleQueue,
  billingWebhookQueue,
} from "./modules/billing/billing.queue.js";
import { mediaQueue } from "./modules/media/media.queue.js";
import { publishingQueue } from "./modules/publishing/publishing.queue.js";

const app = await createApp();
app.addHook("onClose", async () => {
  await Promise.all([
    billingLifecycleQueue.close(),
    billingWebhookQueue.close(),
    mediaQueue.close(),
    publishingQueue.close(),
  ]);
});

try {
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
