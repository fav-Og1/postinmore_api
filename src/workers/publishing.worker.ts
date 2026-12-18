import { publishingQueue, startPublishingWorker } from "../modules/publishing/publishing.queue.js";
import { prisma } from "../database/prisma.js";

let worker: Awaited<ReturnType<typeof startPublishingWorker>> | undefined;
let shutdownPromise: Promise<void> | undefined;

async function shutdown(signal?: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.info("Publishing worker shutting down", { signal: signal ?? "startup-error" });
    try {
      await worker?.close();
      await publishingQueue.close();
      await prisma.$disconnect();
    } catch (error) {
      console.error("Publishing worker shutdown failed", { error });
      process.exitCode = 1;
    }
  })();
  return shutdownPromise;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  worker = await startPublishingWorker();
  worker.on("error", (error) => console.error("Publishing worker error", {
    name: error.name,
    message: error.message,
  }));
  await worker.waitUntilReady();
  console.info("Publishing worker started", { queue: "content-publishing" });
} catch (error) {
  console.error("Publishing worker failed to start", { error });
  process.exitCode = 1;
  await shutdown();
}
