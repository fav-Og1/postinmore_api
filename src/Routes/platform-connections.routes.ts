import type { FastifyPluginAsync } from "fastify";
import { beginChannelOAuthController, completeChannelOAuthController } from "../Controllers/channel-oauth.controller.js";
import { listPublishingCapabilitiesController } from "../Controllers/platform-capabilities.controller.js";
import { beginFacebookConnectionController, beginInstagramConnectionController, beginTikTokPostForMeConnectionController, postForMeCallbackController, postForMeWebhookController } from "../Controllers/post-for-me-connection.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};
const platformParams = { type: "object", required: ["platform"], properties: { platform: { type: "string", enum: ["tiktok", "youtube", "google", "linkedin", "x"] } } };

export const platformConnectionsRoutes: FastifyPluginAsync = async (app) => {
  app.get("/capabilities", { schema: { tags: ["integrations"], summary: "List channel readiness and provider capabilities", headers: organizationHeader } }, listPublishingCapabilitiesController);

  app.post("/facebook/start", { schema: { tags: ["integrations"], summary: "Start Facebook connection through Post for Me", headers: organizationHeader } }, beginFacebookConnectionController);

  app.post("/instagram/start", { schema: { tags: ["integrations"], summary: "Start Instagram connection through Post for Me", headers: organizationHeader } }, beginInstagramConnectionController);

  app.post("/tiktok/post-for-me/start", { schema: { tags: ["integrations"], summary: "Start TikTok connection through Post for Me", headers: organizationHeader } }, beginTikTokPostForMeConnectionController);

  app.get("/post-for-me/callback", { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, schema: { tags: ["integrations"], summary: "Receive the configured Post for Me OAuth callback" } }, postForMeCallbackController);

  app.post("/post-for-me/webhook", { config: { rateLimit: { max: 120, timeWindow: 60_000 } }, schema: { tags: ["integrations"], summary: "Receive verified Post for Me account events" } }, postForMeWebhookController);

  app.get("/oauth/:platform/start", {
    schema: { tags: ["integrations"], summary: "Start OAuth for a publishing channel, separate from sign-in OAuth", headers: organizationHeader, params: platformParams },
  }, beginChannelOAuthController);

  app.get("/oauth/:platform/callback", {
    config: { rateLimit: { max: 20, timeWindow: 60_000 } },
    schema: { tags: ["integrations"], summary: "Complete a publishing channel OAuth connection", params: platformParams },
  }, completeChannelOAuthController);
};
