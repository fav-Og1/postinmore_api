import { describe, expect, it } from "vitest";
import {
  canRevokeMembership,
  canTransferOwnership,
  hasOneAccountPerPlatform,
  hasPermission,
  type AccessGrant,
} from "../src/modules/organizations/access-policy.js";

const member = (overrides: Partial<AccessGrant> = {}): AccessGrant => ({
  membershipRole: "MEMBER",
  isOrganizationOwner: false,
  permissions: [],
  categoryRoles: [],
  ...overrides,
});

describe("organization permission policy", () => {
  it("grants owners all permissions only when owner identity is consistent", () => {
    expect(hasPermission(member({ membershipRole: "OWNER", isOrganizationOwner: true }), "MANAGE_SUBSCRIPTION")).toBe(true);
    expect(hasPermission(member({ membershipRole: "OWNER", isOrganizationOwner: false }), "MANAGE_SUBSCRIPTION")).toBe(false);
  });

  it("applies category roles only to the assigned category", () => {
    const grant = member({ categoryRoles: [{ role: "ADMIN", category: "SOCIAL" }] });
    expect(hasPermission(grant, "PUBLISH_NOW", "SOCIAL")).toBe(true);
    expect(hasPermission(grant, "PUBLISH_NOW", "PUBLISHING_PLATFORMS")).toBe(false);
  });

  it("limits reviewer role to review and view actions", () => {
    const grant = member({ categoryRoles: [{ role: "REVIEWER", category: "GLOBAL" }] });
    expect(hasPermission(grant, "APPROVE_CONTENT", "SOCIAL")).toBe(true);
    expect(hasPermission(grant, "DELETE_CONTENT", "SOCIAL")).toBe(false);
  });

  it("supports explicit permission grants", () => {
    const grant = member({ permissions: [{ permission: "CREATE_CONTENT", category: "GLOBAL" }] });
    expect(hasPermission(grant, "CREATE_CONTENT", "SOCIAL")).toBe(true);
    expect(hasPermission(grant, "DELETE_CONTENT", "SOCIAL")).toBe(false);
  });

  it("allows only safe member revocation combinations", () => {
    expect(canRevokeMembership("OWNER", "MEMBER")).toBe(true);
    expect(canRevokeMembership("OWNER", "ADMIN")).toBe(true);
    expect(canRevokeMembership("ADMIN", "MEMBER")).toBe(true);
    expect(canRevokeMembership("ADMIN", "ADMIN")).toBe(false);
    expect(canRevokeMembership("OWNER", "OWNER")).toBe(false);
  });

  it("allows only the owner to transfer ownership", () => {
    expect(canTransferOwnership("OWNER", "MEMBER")).toBe(true);
    expect(canTransferOwnership("OWNER", "ADMIN")).toBe(true);
    expect(canTransferOwnership("ADMIN", "MEMBER")).toBe(false);
    expect(canTransferOwnership("OWNER", "OWNER")).toBe(false);
  });

  it("enforces one destination account per platform", () => {
    expect(hasOneAccountPerPlatform([{ platform: "FACEBOOK" }, { platform: "INSTAGRAM" }])).toBe(true);
    expect(hasOneAccountPerPlatform([{ platform: "FACEBOOK" }, { platform: "FACEBOOK" }])).toBe(false);
  });
});
