import type { FastifyPluginAsync } from "fastify";
import {
  createOrganizationController,
  getCurrentOrganizationController,
  listCurrentOrganizationMembersController,
  listOrganizationsController,
  updateCurrentOrganizationController,
  updateMemberAccessController,
  createInvitationController,
  listInvitationsController,
  listPendingInvitationsController,
  cancelInvitationController,
  acceptInvitationController,
  acceptInvitationByIdController,
  createPlatformAccountController,
  listPlatformAccountsController,
  replaceDestinationAssignmentsController,
  listDestinationAssignmentsController,
  revokeMembershipController,
  transferOwnershipController,
} from "../Controllers/organization.controller.js";
import { getApprovalPolicyController, setApprovalPolicyController } from "../Controllers/content.controller.js";
import { disconnectPlatformAccountController } from "../Controllers/post-for-me-connection.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};

export const organizationRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", {
    schema: { tags: ["organizations"], summary: "List organizations the current user belongs to" },
  }, listOrganizationsController);

  app.post("/", {
    schema: {
      tags: ["organizations"],
      summary: "Create an organization and make the current user its owner and first member",
      body: {
        type: "object",
        additionalProperties: false,
        required: ["name"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 160 },
          timezone: { type: "string", minLength: 1, maxLength: 64, default: "UTC" },
        },
      },
    },
  }, createOrganizationController);

  app.get("/current", {
    schema: {
      tags: ["organizations"],
      summary: "Get the selected organization and the current user's effective membership capabilities",
      headers: organizationHeader,
      response: {
        200: {
          type: "object",
          required: ["id", "name", "timezone", "createdAt", "membershipId", "role", "membership"],
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string" },
            timezone: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
            membershipId: { type: "string", format: "uuid" },
            role: { type: "string", enum: ["OWNER", "ADMIN", "MEMBER"] },
            membership: {
              type: "object",
              required: ["membershipId", "organizationId", "userId", "role", "isOwner", "isAdmin", "permissions", "categoryRoles", "capabilities", "categoryCapabilities"],
              properties: {
                membershipId: { type: "string", format: "uuid" },
                organizationId: { type: "string", format: "uuid" },
                userId: { type: "string", format: "uuid" },
                role: { type: "string", enum: ["OWNER", "ADMIN", "MEMBER"] },
                isOwner: { type: "boolean" },
                isAdmin: { type: "boolean" },
                permissions: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["permission", "category"],
                    properties: {
                      permission: { type: "string", enum: ["VIEW_CONTENT", "CREATE_CONTENT", "EDIT_CONTENT", "DELETE_CONTENT", "SUBMIT_FOR_APPROVAL", "APPROVE_CONTENT", "REJECT_CONTENT", "PUBLISH_NOW", "SCHEDULE_PUBLISHING", "MANAGE_DESTINATIONS", "CONNECT_INTEGRATIONS", "ASSIGN_DESTINATIONS", "MANAGE_MEMBERS", "MANAGE_INVITATIONS", "MANAGE_SUBSCRIPTION", "VIEW_ANALYTICS", "VIEW_AUDIT_LOGS"] },
                      category: { type: "string", enum: ["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"] },
                    },
                  },
                },
                categoryRoles: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["role", "category"],
                    properties: {
                      role: { type: "string", enum: ["ADMIN", "REVIEWER"] },
                      category: { type: "string", enum: ["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"] },
                    },
                  },
                },
                capabilities: { type: "object", additionalProperties: { type: "boolean" } },
                categoryCapabilities: {
                  type: "object",
                  properties: {
                    SOCIAL: { type: "object", additionalProperties: { type: "boolean" } },
                    COMMUNITY_MESSAGING: { type: "object", additionalProperties: { type: "boolean" } },
                    PUBLISHING_PLATFORMS: { type: "object", additionalProperties: { type: "boolean" } },
                  },
                  additionalProperties: false,
                },
              },
            },
          },
        },
      },
    },
  }, getCurrentOrganizationController);

  app.patch("/current", {
    schema: {
      tags: ["organizations"],
      summary: "Update organization name or timezone (owner only)",
      headers: organizationHeader,
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 1, maxLength: 160 },
          timezone: { type: "string", minLength: 1, maxLength: 64 },
        },
      },
    },
  }, updateCurrentOrganizationController);

  app.get("/current/members", {
    schema: {
      tags: ["organizations"],
      summary: "List active members in the selected organization",
      headers: organizationHeader,
      querystring: { type: "object", additionalProperties: false, properties: { cursor: { type: "string", format: "uuid" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 25 } } },
    },
  }, listCurrentOrganizationMembersController);

  app.get("/current/content-approval-policy", {
    schema: { tags: ["organizations"], summary: "Get the selected organization's content approval policy", headers: organizationHeader },
  }, getApprovalPolicyController);

  app.put("/current/content-approval-policy", {
    schema: {
      tags: ["organizations"],
      summary: "Configure content approval and assigned reviewers",
      headers: organizationHeader,
      body: {
        type: "object", additionalProperties: false, required: ["enabled"],
        properties: {
          enabled: { type: "boolean" }, defaultRequired: { type: "boolean", default: true },
          reviewerMembershipIds: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" }, default: [] },
          rules: { type: "array", maxItems: 100, default: [], items: { type: "object", additionalProperties: false, required: ["required"], properties: {
            submitterMembershipIds: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" }, default: [] },
            categories: { type: "array", maxItems: 4, items: { type: "string", enum: ["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"] }, default: [] },
            platformAccountIds: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" }, default: [] },
            required: { type: "boolean" }, reviewerMembershipIds: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" }, default: [] },
          } } },
        },
      },
    },
  }, setApprovalPolicyController);

  app.put("/current/members/:membershipId/access", {
    schema: {
      tags: ["organizations"],
      summary: "Replace a member's explicit permissions and category roles (owner or admin only)",
      headers: organizationHeader,
      params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } },
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          permissions: { type: "array", items: { type: "object", required: ["permission"], additionalProperties: false, properties: { permission: { type: "string", enum: ["VIEW_CONTENT", "CREATE_CONTENT", "EDIT_CONTENT", "DELETE_CONTENT", "SUBMIT_FOR_APPROVAL", "APPROVE_CONTENT", "REJECT_CONTENT", "PUBLISH_NOW", "SCHEDULE_PUBLISHING", "MANAGE_DESTINATIONS", "CONNECT_INTEGRATIONS", "ASSIGN_DESTINATIONS", "MANAGE_MEMBERS", "MANAGE_INVITATIONS", "MANAGE_SUBSCRIPTION", "VIEW_ANALYTICS", "VIEW_AUDIT_LOGS"] }, category: { type: "string", enum: ["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"], default: "GLOBAL" } } } },
          categoryRoles: { type: "array", items: { type: "object", required: ["role", "category"], additionalProperties: false, properties: { role: { type: "string", enum: ["ADMIN", "REVIEWER"] }, category: { type: "string", enum: ["GLOBAL", "SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"] } } } },
        },
      },
    },
  }, updateMemberAccessController);

  app.post("/current/invitations", {
    schema: {
      tags: ["organizations"],
      summary: "Create and email a membership invitation",
      headers: organizationHeader,
      body: {
        type: "object",
        additionalProperties: false,
        required: ["email"],
        properties: {
          email: { type: "string", format: "email", maxLength: 320 },
          role: { type: "string", enum: ["ADMIN", "MEMBER"], default: "MEMBER" },
        },
      },
    },
  }, createInvitationController);

  app.get("/current/invitations", {
    schema: {
      tags: ["organizations"],
      summary: "List organization invitations",
      headers: organizationHeader,
    },
  }, listInvitationsController);

  app.delete("/current/invitations/:invitationId", {
    schema: {
      tags: ["organizations"],
      summary: "Cancel a pending organization invitation",
      headers: organizationHeader,
      params: { type: "object", required: ["invitationId"], properties: { invitationId: { type: "string", format: "uuid" } } },
    },
  }, cancelInvitationController);

  app.get("/invitations/pending", {
    schema: {
      tags: ["organizations"],
      summary: "List pending organization invitations for the authenticated user",
    },
  }, listPendingInvitationsController);

  app.post("/invitations/accept", {
    schema: {
      tags: ["organizations"],
      summary: "Accept an organization invitation for the authenticated user",
      body: {
        type: "object",
        additionalProperties: false,
        required: ["token"],
        properties: { token: { type: "string", minLength: 40, maxLength: 256 } },
      },
    },
  }, acceptInvitationController);

  app.post("/invitations/:invitationId/accept", {
    schema: {
      tags: ["organizations"],
      summary: "Accept a pending organization invitation by invitation ID",
      params: { type: "object", required: ["invitationId"], properties: { invitationId: { type: "string", format: "uuid" } } },
    },
  }, acceptInvitationByIdController);

  app.post("/current/platform-accounts", {
    schema: {
      tags: ["organizations"],
      summary: "Register a channel for the authenticated organization member and permanently lock their platform slot",
      headers: organizationHeader,
      body: {
        type: "object",
        additionalProperties: false,
        required: ["platform", "externalAccountId", "displayName"],
        properties: {
          platform: { type: "string", enum: ["TIKTOK", "X", "LINKEDIN", "THREADS", "PINTEREST", "YOUTUBE", "BLUESKY", "MASTODON", "TUMBLR", "VK", "ODNOKLASSNIKI", "WECHAT", "DOUYIN", "WHATSAPP", "TELEGRAM", "DISCORD", "LINE", "KAKAOTALK", "ZALO", "REDDIT", "WORDPRESS", "GHOST", "DEV_COMMUNITY", "MEDIUM", "SUBSTACK", "NAVER_CAFE"] },
          externalAccountId: { type: "string", minLength: 1, maxLength: 255 },
          displayName: { type: "string", minLength: 1, maxLength: 160 },
        },
      },
    },
  }, createPlatformAccountController);

  app.get("/current/platform-accounts", {
    schema: {
      tags: ["organizations"],
      summary: "List active organization-owned external platform accounts",
      headers: organizationHeader,
    },
  }, listPlatformAccountsController);

  app.delete("/current/platform-accounts/:accountId", {
    schema: { tags: ["organizations"], summary: "Disconnect a platform account and cancel its pending publishing jobs", headers: organizationHeader, params: { type: "object", required: ["accountId"], properties: { accountId: { type: "string", format: "uuid" } } } },
  }, disconnectPlatformAccountController);

  app.put("/current/members/:membershipId/destinations", {
    schema: {
      tags: ["organizations"],
      summary: "Replace a member's one-account-per-platform destination assignments",
      headers: organizationHeader,
      params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } },
      body: {
        type: "object",
        additionalProperties: false,
        properties: { platformAccountIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 100, default: [] } },
      },
    },
  }, replaceDestinationAssignmentsController);

  app.get("/current/members/:membershipId/destinations", {
    schema: {
      tags: ["organizations"],
      summary: "List a member's assigned destination accounts",
      headers: organizationHeader,
      params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } },
    },
  }, listDestinationAssignmentsController);

  app.post("/current/members/:membershipId/revoke", {
    schema: {
      tags: ["organizations"],
      summary: "Revoke an active membership and remove its destination assignments",
      headers: organizationHeader,
      params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } },
    },
  }, revokeMembershipController);

  app.post("/current/ownership/transfer/:membershipId", {
    schema: {
      tags: ["organizations"],
      summary: "Transfer organization ownership to an active member",
      headers: organizationHeader,
      params: { type: "object", required: ["membershipId"], properties: { membershipId: { type: "string", format: "uuid" } } },
    },
  }, transferOwnershipController);
};
