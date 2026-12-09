CREATE TYPE "InstagramTesterStatus" AS ENUM (
  'PENDING_REVIEW',
  'INVITATION_PENDING',
  'INVITATION_SENT',
  'ACCEPTANCE_REPORTED',
  'INVITATION_ACCEPTED',
  'REJECTED',
  'CANCELLED',
  'READY_TO_CONNECT',
  'CONNECTING',
  'CONNECTED'
);

ALTER TABLE "PlatformAccount" ADD COLUMN "authenticationProvider" VARCHAR(40);
ALTER TABLE "PlatformAccount" ADD COLUMN "tokenType" VARCHAR(40);
ALTER TABLE "PlatformAccount" ADD COLUMN "lastVerifiedAt" TIMESTAMPTZ(3);

CREATE TABLE "InstagramTesterRequest" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "requestedByUserId" UUID NOT NULL,
  "instagramUsername" VARCHAR(30) NOT NULL,
  "normalizedUsername" VARCHAR(30) NOT NULL,
  "professionalAccountConfirmed" BOOLEAN NOT NULL DEFAULT false,
  "status" "InstagramTesterStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "invitationSentAt" TIMESTAMPTZ(3),
  "acceptanceReportedAt" TIMESTAMPTZ(3),
  "invitationAcceptedAt" TIMESTAMPTZ(3),
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewedByUserId" UUID,
  "adminNotes" TEXT,
  "rejectionReason" TEXT,
  "adminNotificationSentAt" TIMESTAMPTZ(3),
  "invitationEmailSentAt" TIMESTAMPTZ(3),
  "readyEmailSentAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "InstagramTesterRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InstagramTesterRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "InstagramTesterRequest_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "InstagramTesterRequest_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InstagramTesterRequest_organizationId_normalizedUsername_key" ON "InstagramTesterRequest"("organizationId", "normalizedUsername");
CREATE INDEX "InstagramTesterRequest_organizationId_status_createdAt_idx" ON "InstagramTesterRequest"("organizationId", "status", "createdAt");
CREATE INDEX "InstagramTesterRequest_normalizedUsername_status_idx" ON "InstagramTesterRequest"("normalizedUsername", "status");
