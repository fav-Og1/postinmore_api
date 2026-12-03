import type { FastifyPluginAsync } from "fastify";
import { authRoutes } from "./auth.routes.js";
import { organizationRoutes } from "./organization.routes.js";
import { billingRoutes } from "./billing.routes.js";
import { oauthRoutes } from "./oauth.routes.js";
import { webhookRoutes } from "./webhook.routes.js";
import { contentRoutes } from "./content.routes.js";

export const v1Routes: FastifyPluginAsync = async (app) => {
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(organizationRoutes, { prefix: "/organizations" });
  await app.register(billingRoutes, { prefix: "/billing" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
  await app.register(oauthRoutes, { prefix: "/auth/oauth" });
  await app.register(contentRoutes, { prefix: "/content" });

  app.get("/", async () => ({ service: "postinmore-api", version: "v1" }));
};
