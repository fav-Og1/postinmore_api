import { describe, expect, it } from "vitest";
import { AppError } from "../src/Utils/errors.js";
import { assertInvitationAllowsSignup, hashInvitationToken } from "../src/modules/organizations/invitation-token.js";

const now = new Date("2026-12-02T12:00:00.000Z");
const validInvitation = {
  email: "member@example.com",
  status: "PENDING",
  expiresAt: new Date("2026-12-09T12:00:00.000Z"),
};

function expectInvitationError(action: () => void, code: string) {
  try {
    action();
    throw new Error("Expected invitation validation to fail");
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    expect(error.code).toBe(code);
  }
}

describe("invitation signup validation", () => {
  it("hashes invitation tokens consistently for database lookup", () => {
    expect(hashInvitationToken("secret-token")).toBe(hashInvitationToken("secret-token"));
    expect(hashInvitationToken("secret-token")).not.toBe(hashInvitationToken("different-token"));
  });

  it("allows an unexpired pending invitation only for its normalized email", () => {
    expect(() => assertInvitationAllowsSignup(validInvitation, " Member@Example.com ", now)).not.toThrow();
    expectInvitationError(
      () => assertInvitationAllowsSignup(validInvitation, "other@example.com", now),
      "INVITATION_EMAIL_MISMATCH",
    );
  });

  it("rejects expired or already-used invitations", () => {
    expectInvitationError(
      () => assertInvitationAllowsSignup({ ...validInvitation, expiresAt: now }, validInvitation.email, now),
      "INVITATION_EXPIRED",
    );
    expectInvitationError(
      () => assertInvitationAllowsSignup({ ...validInvitation, status: "ACCEPTED" }, validInvitation.email, now),
      "INVITATION_NOT_PENDING",
    );
  });
});
