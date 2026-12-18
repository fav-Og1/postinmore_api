import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidCalendarDate, isValidIanaTimeZone, getUtcCalendarRange } from "../Utils/date-time.js";
import { ContentStatus } from "../generated/prisma/enums.js";
import { AppError } from "../Utils/errors.js";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import {
  createContentDraft,
  commitContentAction,
  decideContentApproval,
  editContent,
  getContent,
  getApprovalPolicy,
  listContent,
  setApprovalPolicy,
  submitContentForApproval,
} from "../modules/content/content.service.js";

export async function commitContentActionController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    action: z.enum(["DRAFT", "PUBLISH_NOW", "SCHEDULE"]),
    idempotencyKey: z.string().min(8).max(180),
    title: z.string().trim().min(1).max(240).optional(),
    body: z.string().trim().min(1).max(100_000),
    platformAccountIds: z.array(z.string().uuid()).min(1).max(20),
    mediaAssetIds: z.array(z.string().uuid()).max(100).optional(),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
  }).strict().superRefine((value, context) => {
    if (value.action === "SCHEDULE" && !value.scheduledAt) context.addIssue({ code: "custom", path: ["scheduledAt"], message: "scheduledAt is required for SCHEDULE" });
    if (value.action !== "SCHEDULE" && value.scheduledAt) context.addIssue({ code: "custom", path: ["scheduledAt"], message: "scheduledAt is only allowed for SCHEDULE" });
  }), request.body);
  const identity = await requireIdentity(request);
  const result = await commitContentAction(identity.userId, getOrganizationId(request), {
    action: body.action,
    idempotencyKey: body.idempotencyKey,
    body: body.body,
    platformAccountIds: body.platformAccountIds,
    ...(body.title === undefined ? {} : { title: body.title }),
    ...(body.mediaAssetIds === undefined ? {} : { mediaAssetIds: body.mediaAssetIds }),
    ...(body.scheduledAt ? { scheduledAt: new Date(body.scheduledAt) } : {}),
  });
  return reply.code(body.action === "DRAFT" ? 201 : 202).send(result);
}

export async function createContentController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    title: z.string().trim().min(1).max(240).optional(),
    body: z.string().trim().min(1).max(100_000),
    platformAccountIds: z.array(z.string().uuid()).min(1).max(20),
    mediaAssetIds: z.array(z.string().uuid()).max(100).optional(),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.code(201).send(await createContentDraft(identity.userId, organizationId, body));
}

export async function listContentController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    view: z.enum(["library", "calendar", "approvals", "scheduled", "publishing-history"]).default("library"),
    scope: z.literal("ORGANIZATION").optional(),
    status: z.enum(ContentStatus).optional(),
    from: z.string().refine(isValidCalendarDate, "from must be a valid YYYY-MM-DD date").optional(),
    to: z.string().refine(isValidCalendarDate, "to must be a valid YYYY-MM-DD date").optional(),
    timeZone: z.string().refine(isValidIanaTimeZone, "timeZone must be a valid IANA timezone").default("UTC"),
  }).strict(), request.query);
  if ((query.from === undefined) !== (query.to === undefined)) throw new AppError(400, "INVALID_DATE_RANGE", "Both from and to must be supplied together");
  if (query.from && query.to && query.from > query.to) throw new AppError(400, "INVALID_DATE_RANGE", "from must be on or before to");
  if (query.view === "calendar" && (!query.from || !query.to)) throw new AppError(400, "CALENDAR_RANGE_REQUIRED", "Calendar view requires from and to dates");
  if (query.from && query.to && (Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86_400_000 > 366) throw new AppError(400, "DATE_RANGE_TOO_LARGE", "Date range cannot exceed 367 days");
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  const from = query.from ? getUtcCalendarRange("day", query.from, query.timeZone).start : undefined;
  const toExclusive = query.to ? getUtcCalendarRange("day", query.to, query.timeZone).endExclusive : undefined;
  return reply.send(await listContent(identity.userId, organizationId, { limit: query.limit, view: query.view, ...(query.cursor ? { cursor: query.cursor } : {}), ...(query.status ? { status: query.status } : {}), ...(from ? { from } : {}), ...(toExclusive ? { toExclusive } : {}) }));
}

export async function getContentController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await getContent(identity.userId, organizationId, params.id));
}

export async function editContentController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const body = parseBody(z.object({
    title: z.string().trim().min(1).max(240).nullable().optional(),
    body: z.string().trim().min(1).max(100_000).optional(),
    platformAccountIds: z.array(z.string().uuid()).min(1).max(20).optional(),
    mediaAssetIds: z.array(z.string().uuid()).max(100).optional(),
    variants: z.record(z.string(), z.string().max(100_000)).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, "At least one material content change is required"), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await editContent(identity.userId, getOrganizationId(request), params.id, body));
}

export async function submitContentForApprovalController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await submitContentForApproval(identity.userId, getOrganizationId(request), params.id));
}

export async function decideContentApprovalController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const body = parseBody(z.object({ decision: z.enum(["APPROVED", "REJECTED"]), comment: z.string().max(5_000).optional() }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await decideContentApproval(identity.userId, getOrganizationId(request), params.id, body.decision, body.comment));
}

export async function setApprovalPolicyController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    enabled: z.boolean(),
    defaultRequired: z.boolean().default(true),
    reviewerMembershipIds: z.array(z.string().uuid()).max(100).default([]),
    rules: z.array(z.object({
      submitterMembershipIds: z.array(z.string().uuid()).max(100).default([]),
      categories: z.array(z.enum(["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"])).max(4).default([]),
      platformAccountIds: z.array(z.string().uuid()).max(100).default([]),
      required: z.boolean(),
      reviewerMembershipIds: z.array(z.string().uuid()).max(100).default([]),
    }).strict()).max(100).default([]),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await setApprovalPolicy(identity.userId, getOrganizationId(request), body));
}

export async function getApprovalPolicyController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send(await getApprovalPolicy(identity.userId, getOrganizationId(request)));
}
