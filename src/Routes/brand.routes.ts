import type { FastifyPluginAsync } from "fastify";
import { env } from "../config/env.js";
import { storageProvider } from "../modules/media/storage.js";

export const brandRoutes: FastifyPluginAsync = async (app) => {
  app.get("/logo.png", { schema: { tags: ["brand"], summary: "Serve the public brand logo" } }, async (_request, reply) => {
    const image = await storageProvider.readObject(env.OBJECT_STORAGE_BUCKET, "brand/logo.png");
    return reply
      .type("image/png")
      .header("cache-control", "public, max-age=3600")
      .header("content-length", String(image.byteLength))
      .send(Buffer.from(image));
  });
};
