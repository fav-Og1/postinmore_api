import { describe, expect, it } from "vitest";
import { getPlatformAdminGate } from "../src/modules/identity/platform-admin.policy.js";

describe("platform administrator access", () => {
  it("does not infer global access from an organization administrator role", () => {
    expect(getPlatformAdminGate({ isPlatformAdmin: false, mustChangePassword: false })).toBe("NOT_PLATFORM_ADMIN");
  });

  it("requires the seeded administrator to rotate the initial password", () => {
    expect(getPlatformAdminGate({ isPlatformAdmin: true, mustChangePassword: true })).toBe("PASSWORD_CHANGE_REQUIRED");
  });

  it("allows a platform admin after the initial password change", () => {
    expect(getPlatformAdminGate({ isPlatformAdmin: true, mustChangePassword: false })).toBe("ALLOWED");
  });
});
