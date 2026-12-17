import { mkdir } from "node:fs/promises";
import { env } from "../config/env.js";
import { prisma } from "../database/prisma.js";
import { mediaQueue, startMediaWorker } from "../modules/media/media.queue.js";

let worker: Awaited<ReturnType<typeof startMediaWorker>> | undefined;
let shutdownPromise: Promise<void> | undefined;

async function shutdown(signal?: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    console.info("Media worker shutting down", { signal: signal ?? "startup-error" });
    const steps: Array<[string, () => Promise<unknown>]> = [
      ...(worker ? [["worker", () => worker!.close()] as [string, () => Promise<unknown>]] : []),
      ["queue", () => mediaQueue.close()],
      ["database", () => prisma.$disconnect()],
    ];
    for (const [name, close] of steps) {
      try {
        await close();
      } catch (error) {
        console.error("Media worker shutdown step failed", { name, error });
        process.exitCode = 1;
      }
    }
  })();
  return shutdownPromise;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await mkdir(env.MEDIA_TEMP_DIR, { recursive: true });
  worker = await startMediaWorker();
  worker.on("error", (error) => console.error("Media worker error", { name: error.name, message: error.message }));
  await worker.waitUntilReady();
  console.info("Media worker started", { queue: "media-processing", concurrency: env.MEDIA_WORKER_CONCURRENCY });
} catch (error) {
  console.error("Media worker failed to start", { error });
  process.exitCode = 1;
  await shutdown();
}
