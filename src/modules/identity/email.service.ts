import { Resend } from "resend";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";

export async function sendOneTimeCode(input: {
  to: string;
  displayName: string;
  purpose: "Verify your email" | "Reset your password";
  code: string;
  expiresInMinutes: number;
}): Promise<void> {
  if (!env.RESEND_API_KEY || env.RESEND_API_KEY === "re_test_replace_me") {
    throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured");
  }

  const resend = new Resend(env.RESEND_API_KEY);
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: input.to,
    subject: input.purpose,
    text: `Hello ${input.displayName},\n\nYour verification code is ${input.code}. It expires in ${input.expiresInMinutes} minutes. If you did not request this, you can ignore this message.`,
  });
  if (error) {
    console.error({
      event: "otp_email_delivery_failed",
      recipientDomain: input.to.split("@")[1] || null,
      purpose: input.purpose,
      providerErrorName: error.name,
      providerErrorMessage: error.message,
    });
    throw new AppError(503, "EMAIL_DELIVERY_FAILED", "Email delivery failed. Please try again later");
  }
}

export async function sendOrganizationInvitation(input: {
  to: string;
  organizationName: string;
  invitedByName: string;
  inviteUrl: string;
  expiresInHours: number;
}): Promise<void> {
  if (!env.RESEND_API_KEY || env.RESEND_API_KEY === "re_test_replace_me") {
    throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured");
  }

  const resend = new Resend(env.RESEND_API_KEY);
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: input.to,
    subject: `Invitation to join ${input.organizationName}`,
    text: `${input.invitedByName} invited you to join ${input.organizationName}.\n\nAccept the invitation: ${input.inviteUrl}\n\nThis invitation expires in ${input.expiresInHours} hours. If you did not expect it, you can ignore this message.`,
  });
  console.log(error)
  if (error) throw new AppError(503, "EMAIL_DELIVERY_FAILED", "Email delivery failed. Please try again later");
}

