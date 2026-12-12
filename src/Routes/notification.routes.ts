import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId, requireOrganizationMember } from "../Middlewares/organization-context.js";
import { AppError } from "../Utils/errors.js";
import { allowedHttpOriginSet } from "../config/http-origins.js";
import { addNotificationSocket, deleteAllNotifications, deleteNotification, getNotificationSettings, listNotifications, markAllNotificationsRead, markAllNotificationsUnread, markNotificationRead, markNotificationUnread, startNotificationStream, stopNotificationStream, updateNotificationSettings } from "../modules/notifications/notification.service.js";

const headers = { type: "object", required: ["x-organization-id"], properties: { "x-organization-id": { type: "string", format: "uuid" } } };
const settingsSchema = z.object({ contentScheduled: z.boolean(), approvalNeeded: z.boolean(), approvalDecisions: z.boolean(), publishSuccess: z.boolean(), publishFailure: z.boolean() }).strict();
const querySchema = z.object({ organizationId: z.string().uuid() }).strict();

export const notificationRoutes: FastifyPluginAsync = async (app) => {
  await startNotificationStream();
  app.addHook("onClose", stopNotificationStream);

  app.get("/", { schema: { tags: ["notifications"], summary: "List the current user's notifications", headers, querystring: { type: "object", additionalProperties: false, properties: { cursor: { type: "string", format: "uuid" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 25 } } } } }, async (request, reply) => {
    const query = z.object({ cursor: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict().parse(request.query);
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await listNotifications(identity.userId, organizationId, query.cursor, query.limit));
  });

  app.get("/settings", { schema: { tags: ["notifications"], summary: "Get notification preferences", headers } }, async (request, reply) => {
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await getNotificationSettings(identity.userId, organizationId));
  });
  app.put("/settings", { schema: { tags: ["notifications"], summary: "Replace notification preferences", headers, body: { type: "object", additionalProperties: false, required: ["contentScheduled", "approvalNeeded", "approvalDecisions", "publishSuccess", "publishFailure"], properties: { contentScheduled: { type: "boolean" }, approvalNeeded: { type: "boolean" }, approvalDecisions: { type: "boolean" }, publishSuccess: { type: "boolean" }, publishFailure: { type: "boolean" } } } } }, async (request, reply) => {
    const body = settingsSchema.parse(request.body);
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await updateNotificationSettings(identity.userId, organizationId, body));
  });

  app.post("/:id/read", { schema: { tags: ["notifications"], summary: "Mark a notification as read", headers, params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await markNotificationRead(identity.userId, organizationId, params.id));
  });
  app.post("/read-all", { schema: { tags: ["notifications"], summary: "Mark all notifications as read", headers } }, async (request, reply) => {
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await markAllNotificationsRead(identity.userId, organizationId));
  });
  app.post("/unread-all", { schema: { tags: ["notifications"], summary: "Mark all notifications as unread", headers } }, async (request, reply) => {
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await markAllNotificationsUnread(identity.userId, organizationId));
  });
  app.delete("/", { schema: { tags: ["notifications"], summary: "Delete all notifications for the current user", headers } }, async (request, reply) => {
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await deleteAllNotifications(identity.userId, organizationId));
  });
  app.post("/:id/unread", { schema: { tags: ["notifications"], summary: "Mark a notification as unread", headers, params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await markNotificationUnread(identity.userId, organizationId, params.id));
  });
  app.delete("/:id", { schema: { tags: ["notifications"], summary: "Delete a notification", headers, params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    const identity = await requireIdentity(request);
    const organizationId = getOrganizationId(request);
    return reply.send(await deleteNotification(identity.userId, organizationId, params.id));
  });

  app.get("/ws", { websocket: true, schema: { tags: ["notifications"], summary: "Stream notification.created events for the authenticated user", querystring: { type: "object", required: ["organizationId"], properties: { organizationId: { type: "string", format: "uuid" } } } } }, (socket, request) => {
    void (async () => {
      try {
        const { organizationId } = querySchema.parse(request.query);
        const origin = request.headers.origin;
        if (origin && !allowedHttpOriginSet.has(origin)) throw new AppError(403, "WEBSOCKET_ORIGIN_DENIED", "This origin is not allowed");
        const identity = await requireIdentity(request);
        await requireOrganizationMember(identity.userId, organizationId);
        addNotificationSocket(organizationId, identity.userId, socket);
      } catch {
        socket.close(4401, "Authentication or organization access required");
      }
    })();
  });
};
