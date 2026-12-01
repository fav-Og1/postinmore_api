import type { FastifyPluginAsync } from "fastify";
import { authRoutes } from "./auth.routes.js";
import { organizationRoutes } from "./organization.routes.js";
import { billingRoutes } from "./billing.routes.js";
import { oauthRoutes } from "./oauth.routes.js";

export const v1Routes: FastifyPluginAsync = async (app) => {
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(organizationRoutes, { prefix: "/organizations" });
  await app.register(billingRoutes, { prefix: "/billing" });
  await app.register(oauthRoutes, { prefix: "/auth/oauth" });

  app.get("/", async () => ({ service: "digital-saturation-api", version: "v1" }));
};
