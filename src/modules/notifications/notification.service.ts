import { Redis } from "ioredis";
import type { WebSocket } from "@fastify/websocket";
import { prisma } from "../../database/prisma.js";
import { redis } from "../../database/redis.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { AppError } from "../../Utils/errors.js";
import type { NotificationType } from "../../generated/prisma/client.js";

const stream = "notifications:events";
const domainStream = "realtime:events";
const sockets = new Map<string, Set<WebSocket>>();
const organizationSockets = new Map<string, Set<WebSocket>>();
let subscriber: Redis | undefined;
let startPromise: Promise<void> | undefined;
const key = (organizationId: string, userId: string) => `${organizationId}:${userId}`;

export async function startNotificationStream() {
  if (startPromise) return startPromise;
  startPromise = (async () => {
    subscriber = redis.duplicate();
    subscriber.on("message", (channel, raw) => {
      if (channel !== stream && channel !== domainStream) return;
      try {
        const event = JSON.parse(raw) as { organizationId: string; userId?: string; type: string; data: unknown };
        const recipients = event.userId ? sockets.get(key(event.organizationId, event.userId)) ?? [] : organizationSockets.get(event.organizationId) ?? [];
        for (const socket of recipients) {
          if (socket.readyState === 1) socket.send(JSON.stringify({ type: event.type, data: event.data }));
        }
      } catch { /* Ignore malformed internal pub/sub messages. */ }
    });
    if (subscriber.status === "wait") await subscriber.connect();
    await subscriber.subscribe(stream, domainStream);
  })();
  return startPromise;
}

export async function stopNotificationStream() {
  if (!subscriber) return;
  await subscriber.quit();
  subscriber = undefined;
  startPromise = undefined;
}

export function addNotificationSocket(organizationId: string, userId: string, socket: WebSocket) {
  const socketKey = key(organizationId, userId);
  const entries = sockets.get(socketKey) ?? new Set<WebSocket>();
  entries.add(socket);
  sockets.set(socketKey, entries);
  const orgEntries = organizationSockets.get(organizationId) ?? new Set<WebSocket>();
  orgEntries.add(socket);
  organizationSockets.set(organizationId, orgEntries);
  let alive = true;
  const heartbeat = setInterval(() => {
    if (!alive) { socket.terminate(); return; }
    alive = false;
    socket.ping();
  }, 30_000);
  heartbeat.unref();
  socket.on("pong", () => { alive = true; });
  socket.on("close", () => {
    clearInterval(heartbeat);
    entries.delete(socket);
    if (!entries.size) sockets.delete(socketKey);
    orgEntries.delete(socket);
    if (!orgEntries.size) organizationSockets.delete(organizationId);
  });
  socket.send(JSON.stringify({ type: "connected", data: { organizationId } }));
}

export async function publishRealtimeEvent(organizationId: string, type: string, data: Record<string, unknown>) {
  try { await redis.publish(domainStream, JSON.stringify({ organizationId, type, data })); }
  catch { /* REST snapshots remain the recovery path when realtime delivery is unavailable. */ }
}

async function publishUserNotificationEvent(organizationId: string, userId: string, type: string, data: Record<string, unknown>) {
  try { await redis.publish(stream, JSON.stringify({ organizationId, userId, type, data })); }
  catch { /* Persisted notification state remains available through REST. */ }
}

const enabledByDefault: Record<NotificationType, keyof NotificationSettings> = {
  CONTENT_SCHEDULED: "contentScheduled",
  CONTENT_NEEDS_APPROVAL: "approvalNeeded",
  APPROVAL_DECIDED: "approvalDecisions",
  PUBLISH_SUCCEEDED: "publishSuccess",
  PUBLISH_FAILED: "publishFailure",
  PUBLISH_REQUIRES_ACTION: "publishFailure",
};

export type NotificationSettings = {
  contentScheduled: boolean;
  approvalNeeded: boolean;
  approvalDecisions: boolean;
  publishSuccess: boolean;
  publishFailure: boolean;
};

export async function createUserNotifications(input: {
  organizationId: string;
  userIds: string[];
  type: NotificationType;
  title: string;
  body: string;
  resourceType?: string;
  resourceId?: string;
  data?: Record<string, unknown>;
}) {
  try {
    const userIds = [...new Set(input.userIds)];
    if (!userIds.length) return [];
    const preferences = await prisma.notificationPreference.findMany({ where: { organizationId: input.organizationId, userId: { in: userIds } } });
    const preferenceByUser = new Map(preferences.map((row) => [row.userId, row]));
    const preferenceKey = enabledByDefault[input.type];
    const enabledUserIds = userIds.filter((id) => preferenceByUser.get(id)?.[preferenceKey] ?? (preferenceKey === "approvalNeeded" || preferenceKey === "approvalDecisions" || preferenceKey === "publishFailure"));
    if (!enabledUserIds.length) return [];
    const created = await Promise.all(enabledUserIds.map((userId) => prisma.notification.create({ data: {
      organizationId: input.organizationId,
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      ...(input.resourceType ? { resourceType: input.resourceType } : {}),
      ...(input.resourceId ? { resourceId: input.resourceId } : {}),
      data: (input.data ?? {}) as never,
    } })));
    await Promise.all(created.map(async (notification) => {
      try { await redis.publish(stream, JSON.stringify({ organizationId: input.organizationId, userId: notification.userId, type: "notification.created", data: notification })); }
      catch { /* The persisted notification remains available through REST if realtime delivery is down. */ }
    }));
    return created;
  } catch {
    // Notifications are side effects; they must not reverse an already committed approval or publish operation.
    return [];
  }
}

export async function listNotifications(userId: string, organizationId: string, cursor?: string, limit = 25) {
  await requireOrganizationMember(userId, organizationId);
  const [items, unreadCount, total] = await Promise.all([
    prisma.notification.findMany({ where: { organizationId, userId }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), take: limit + 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    prisma.notification.count({ where: { organizationId, userId, readAt: null } }),
    prisma.notification.count({ where: { organizationId, userId } }),
  ]);
  const hasMore = items.length > limit;
  const page = items.slice(0, limit);
  return { items: page, unreadCount, total, nextCursor: hasMore ? page.at(-1)?.id ?? null : null };
}

export async function getNotificationSettings(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const { id: _id, organizationId: _org, userId: _user, createdAt: _created, updatedAt: _updated, ...settings } = await prisma.notificationPreference.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    update: {},
    create: { organizationId, userId },
  });
  return settings;
}

export async function updateNotificationSettings(userId: string, organizationId: string, settings: NotificationSettings) {
  await requireOrganizationMember(userId, organizationId);
  const { id: _id, organizationId: _org, userId: _user, createdAt: _created, updatedAt: _updated, ...saved } = await prisma.notificationPreference.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    update: settings,
    create: { organizationId, userId, ...settings },
  });
  return saved;
}

export async function markNotificationRead(userId: string, organizationId: string, notificationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const result = await prisma.notification.updateMany({ where: { id: notificationId, organizationId, userId, readAt: null }, data: { readAt: new Date() } });
  if (!result.count) {
    const exists = await prisma.notification.count({ where: { id: notificationId, organizationId, userId } });
    if (!exists) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  const notification = await prisma.notification.findFirst({ where: { id: notificationId, organizationId, userId }, select: { id: true, readAt: true } });
  await publishUserNotificationEvent(organizationId, userId, "notification.updated", { id: notificationId, read: true, readAt: notification?.readAt ?? null });
  return { id: notificationId, read: true, readAt: notification?.readAt ?? null };
}

export async function markAllNotificationsRead(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const result = await prisma.notification.updateMany({ where: { organizationId, userId, readAt: null }, data: { readAt: new Date() } });
  if (result.count) await publishUserNotificationEvent(organizationId, userId, "notifications.read_all", { updatedCount: result.count });
  return { updatedCount: result.count };
}

export async function markNotificationUnread(userId: string, organizationId: string, notificationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const existing = await prisma.notification.findFirst({ where: { id: notificationId, organizationId, userId }, select: { id: true } });
  if (!existing) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  const result = await prisma.notification.updateMany({ where: { id: notificationId, organizationId, userId, readAt: { not: null } }, data: { readAt: null } });
  await publishUserNotificationEvent(organizationId, userId, "notification.updated", { id: notificationId, read: false, readAt: null });
  return { id: notificationId, read: false, updated: result.count > 0 };
}

export async function markAllNotificationsUnread(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const result = await prisma.notification.updateMany({ where: { organizationId, userId, readAt: { not: null } }, data: { readAt: null } });
  if (result.count) await publishUserNotificationEvent(organizationId, userId, "notifications.unread_all", { updatedCount: result.count });
  return { updatedCount: result.count };
}

export async function deleteNotification(userId: string, organizationId: string, notificationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const result = await prisma.notification.deleteMany({ where: { id: notificationId, organizationId, userId } });
  if (!result.count) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
  await publishUserNotificationEvent(organizationId, userId, "notification.deleted", { id: notificationId });
  return { id: notificationId, deleted: true };
}

export async function deleteAllNotifications(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const result = await prisma.notification.deleteMany({ where: { organizationId, userId } });
  await publishUserNotificationEvent(organizationId, userId, "notifications.deleted_all", { deletedCount: result.count });
  return { deletedCount: result.count };
}
