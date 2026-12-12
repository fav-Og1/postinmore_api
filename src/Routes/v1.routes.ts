import type { FastifyPluginAsync } from "fastify";
import { authRoutes } from "./auth.routes.js";
import { organizationRoutes } from "./organization.routes.js";
import { billingRoutes } from "./billing.routes.js";
import { oauthRoutes } from "./oauth.routes.js";
import { webhookRoutes } from "./webhook.routes.js";
import { contentRoutes } from "./content.routes.js";
import { mediaRoutes } from "./media.routes.js";
import { platformConnectionsRoutes } from "./platform-connections.routes.js";
import { publishingRoutes } from "./publishing.routes.js";
import { dashboardRoutes } from "./dashboard.routes.js";
import { notificationRoutes } from "./notification.routes.js";
import { analyticsRoutes } from "./analytics.routes.js";
import { brandRoutes } from "./brand.routes.js";

export const v1Routes: FastifyPluginAsync = async (app) => {
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(organizationRoutes, { prefix: "/organizations" });
  await app.register(billingRoutes, { prefix: "/billing" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
  await app.register(oauthRoutes, { prefix: "/auth/oauth" });
  await app.register(contentRoutes, { prefix: "/content" });
  await app.register(mediaRoutes, { prefix: "/media" });
  await app.register(platformConnectionsRoutes, { prefix: "/platform-connections" });
  await app.register(publishingRoutes, { prefix: "/content" });
  await app.register(dashboardRoutes, { prefix: "/dashboard" });
  await app.register(notificationRoutes, { prefix: "/notifications" });
  await app.register(analyticsRoutes, { prefix: "/analytics" });
  await app.register(brandRoutes, { prefix: "/brand" });

  app.get("/", async () => ({ service: "postinmore-api", version: "v1" }));
};
