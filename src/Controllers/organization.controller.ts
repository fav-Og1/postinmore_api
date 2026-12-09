import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CategoryRoleType, ExternalPlatform, OrganizationPermission, PublishingCategory } from "../generated/prisma/enums.js";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import {
  createOrganization,
  getOrganization,
  listOrganizationMembers,
  listOrganizations,
  updateOrganization,
  updateMemberAccess,
  createOrganizationInvitation,
  listOrganizationInvitations,
  listPendingOrganizationInvitations,
  cancelOrganizationInvitation,
  acceptOrganizationInvitation,
  acceptOrganizationInvitationById,
  createPlatformAccount,
  listPlatformAccounts,
  replaceDestinationAssignments,
  listDestinationAssignments,
  revokeOrganizationMembership,
  transferOrganizationOwnership,
} from "../modules/organizations/organization.service.js";

export async function listOrganizationsController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send({ organizations: await listOrganizations(identity.userId) });
}

export async function createOrganizationController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    name: z.string().trim().min(1).max(160),
    timezone: z.string().trim().min(1).max(64).default("UTC"),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organization = await createOrganization(identity.userId, body, request.id);
  return reply.code(201).send(organization);
}

export async function getCurrentOrganizationController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await getOrganization(identity.userId, organizationId));
}

export async function updateCurrentOrganizationController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    name: z.string().trim().min(1).max(160).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
  }).strict().refine((value) => value.name !== undefined || value.timezone !== undefined, "Provide at least one field to update"), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await updateOrganization(identity.userId, organizationId, body, request.id));
}

export async function listCurrentOrganizationMembersController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({ cursor: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict(), request.query);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await listOrganizationMembers(identity.userId, organizationId, query.cursor, query.limit));
}

export async function updateMemberAccessController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ membershipId: z.string().uuid() }), request.params);
  const body = parseBody(z.object({
    permissions: z.array(z.object({
      permission: z.enum(OrganizationPermission),
      category: z.enum(PublishingCategory).default("GLOBAL"),
    }).strict()).max(100).default([]),
    categoryRoles: z.array(z.object({
      role: z.enum(CategoryRoleType),
      category: z.enum(PublishingCategory),
    }).strict()).max(20).default([]),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await updateMemberAccess(identity.userId, organizationId, params.membershipId, body, request.id));
}

export async function createInvitationController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    email: z.string().trim().email().max(320),
    role: z.enum(["ADMIN", "MEMBER"]).default("MEMBER"),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.code(201).send(await createOrganizationInvitation(
    identity.userId,
    organizationId,
    body.email,
    body.role,
    request.id,
  ));
}

export async function listInvitationsController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send({ invitations: await listOrganizationInvitations(identity.userId, organizationId) });
}

export async function listPendingInvitationsController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send({ invitations: await listPendingOrganizationInvitations(identity.userId) });
}

export async function cancelInvitationController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ invitationId: z.string().uuid() }), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await cancelOrganizationInvitation(
    identity.userId,
    organizationId,
    params.invitationId,
    request.id,
  ));
}

export async function acceptInvitationController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    token: z.string().min(40).max(256),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await acceptOrganizationInvitation(identity.userId, body.token, request.id));
}

export async function acceptInvitationByIdController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ invitationId: z.string().uuid() }), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await acceptOrganizationInvitationById(identity.userId, params.invitationId, request.id));
}

export async function createPlatformAccountController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    platform: z.enum(ExternalPlatform),
    externalAccountId: z.string().trim().min(1).max(255),
    displayName: z.string().trim().min(1).max(160),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.code(201).send(await createPlatformAccount(
    identity.userId,
    organizationId,
    body,
    request.id,
  ));
}

export async function listPlatformAccountsController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send({ accounts: await listPlatformAccounts(identity.userId, organizationId) });
}

export async function replaceDestinationAssignmentsController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ membershipId: z.string().uuid() }), request.params);
  const body = parseBody(z.object({
    platformAccountIds: z.array(z.string().uuid()).max(100).default([]),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await replaceDestinationAssignments(
    identity.userId,
    organizationId,
    params.membershipId,
    body.platformAccountIds,
    request.id,
  ));
}

export async function listDestinationAssignmentsController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ membershipId: z.string().uuid() }), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send({
    assignments: await listDestinationAssignments(identity.userId, organizationId, params.membershipId),
  });
}

export async function revokeMembershipController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ membershipId: z.string().uuid() }), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await revokeOrganizationMembership(
    identity.userId,
    organizationId,
    params.membershipId,
    request.id,
  ));
}

export async function transferOwnershipController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ membershipId: z.string().uuid() }), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await transferOrganizationOwnership(
    identity.userId,
    organizationId,
    params.membershipId,
    request.id,
  ));
}

