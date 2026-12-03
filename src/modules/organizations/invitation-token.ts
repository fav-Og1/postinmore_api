import { createHash } from "node:crypto";
import { AppError } from "../../Utils/errors.js";

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function assertInvitationAllowsSignup(
  invitation: { email: string; status: string; expiresAt: Date },
  signupEmail: string,
  now: Date,
): void {
  if (invitation.status !== "PENDING") {
    throw new AppError(409, "INVITATION_NOT_PENDING", "This invitation is no longer pending");
  }
  if (invitation.expiresAt <= now) {
    throw new AppError(410, "INVITATION_EXPIRED", "This invitation has expired");
  }
  if (invitation.email.trim().toLowerCase() !== signupEmail.trim().toLowerCase()) {
    throw new AppError(403, "INVITATION_EMAIL_MISMATCH", "This invitation belongs to a different email address");
  }
}
