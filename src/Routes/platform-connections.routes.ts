import type { FastifyPluginAsync } from "fastify";
import { beginChannelOAuthController, completeChannelOAuthController } from "../Controllers/channel-oauth.controller.js";
import { listPublishingCapabilitiesController } from "../Controllers/platform-capabilities.controller.js";
import { beginOutstandConnectionController, finalizeFacebookConnectionController, getPendingFacebookPagesController, outstandConnectionCallbackController } from "../Controllers/outstand-connection.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};
const platformParams = { type: "object", required: ["platform"], properties: { platform: { type: "string", enum: ["tiktok", "youtube", "google", "linkedin", "x"] } } };

export const platformConnectionsRoutes: FastifyPluginAsync = async (app) => {
  app.get("/capabilities", { schema: { tags: ["integrations"], summary: "List channel readiness and provider capabilities", headers: organizationHeader } }, listPublishingCapabilitiesController);

  app.post("/facebook/start", { schema: { tags: ["integrations"], summary: "Start Facebook Managed Keys account connection", headers: organizationHeader } }, beginOutstandConnectionController);
  app.post("/instagram/start", { schema: { tags: ["integrations"], summary: "Start Instagram Managed Keys account connection", headers: organizationHeader } }, beginOutstandConnectionController);
  app.get("/outstand/facebook/callback", { config: { rateLimit: { max: 20, timeWindow: 60_000 } }, schema: { tags: ["integrations"], summary: "Receive Facebook callback from Outstand Managed Keys" } }, outstandConnectionCallbackController);
  app.get("/outstand/instagram/callback", { config: { rateLimit: { max: 20, timeWindow: 60_000 } }, schema: { tags: ["integrations"], summary: "Receive Instagram callback from Outstand Managed Keys" } }, outstandConnectionCallbackController);
  app.get("/facebook/pending/:attemptId", { schema: { tags: ["integrations"], summary: "List Facebook Pages for a pending connection", headers: organizationHeader } }, getPendingFacebookPagesController);
  app.post("/facebook/pending/:attemptId/finalize", { schema: { tags: ["integrations"], summary: "Finalize selected Facebook Page connections", headers: organizationHeader } }, finalizeFacebookConnectionController);

  app.get("/oauth/:platform/start", {
    schema: { tags: ["integrations"], summary: "Start OAuth for a publishing channel, separate from sign-in OAuth", headers: organizationHeader, params: platformParams },
  }, beginChannelOAuthController);

  app.get("/oauth/:platform/callback", {
    config: { rateLimit: { max: 20, timeWindow: 60_000 } },
    schema: { tags: ["integrations"], summary: "Complete a publishing channel OAuth connection", params: platformParams },
  }, completeChannelOAuthController);
};
