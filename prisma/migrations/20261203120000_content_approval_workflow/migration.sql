CREATE TYPE "ContentApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'INVALIDATED');
CREATE TYPE "ApprovalDecisionStatus" AS ENUM ('APPROVED', 'REJECTED');
ALTER TABLE "Content" ADD COLUMN "approvedVersion" INTEGER;
ALTER TABLE "ContentVersion" ADD COLUMN "snapshot" JSONB NOT NULL DEFAULT '{}'::JSONB;

CREATE TABLE "ApprovalPolicy" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ApprovalPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApprovalPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ApprovalPolicy_organizationId_key" ON "ApprovalPolicy"("organizationId");
CREATE UNIQUE INDEX "ApprovalPolicy_organizationId_id_key" ON "ApprovalPolicy"("organizationId", "id");

CREATE TABLE "ApprovalReviewer" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "policyId" UUID NOT NULL,
  "membershipId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApprovalReviewer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApprovalReviewer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalReviewer_policy_fkey" FOREIGN KEY ("organizationId", "policyId") REFERENCES "ApprovalPolicy"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalReviewer_membership_fkey" FOREIGN KEY ("organizationId", "membershipId") REFERENCES "Membership"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ApprovalReviewer_policyId_membershipId_key" ON "ApprovalReviewer"("policyId", "membershipId");
CREATE INDEX "ApprovalReviewer_organizationId_membershipId_idx" ON "ApprovalReviewer"("organizationId", "membershipId");

CREATE TABLE "ContentApproval" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentId" UUID NOT NULL,
  "contentVersionId" UUID NOT NULL,
  "status" "ContentApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "submittedById" UUID NOT NULL,
  "decidedById" UUID,
  "decisionComment" TEXT,
  "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ContentApproval_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ContentApproval_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentApproval_content_fkey" FOREIGN KEY ("organizationId", "contentId") REFERENCES "Content"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentApproval_version_fkey" FOREIGN KEY ("organizationId", "contentVersionId") REFERENCES "ContentVersion"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ContentApproval_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ContentApproval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContentApproval_organizationId_id_key" ON "ContentApproval"("organizationId", "id");
CREATE UNIQUE INDEX "ContentApproval_contentVersionId_key" ON "ContentApproval"("contentVersionId");
CREATE INDEX "ContentApproval_organizationId_status_submittedAt_idx" ON "ContentApproval"("organizationId", "status", "submittedAt");

CREATE TABLE "ApprovalDecision" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentApprovalId" UUID NOT NULL,
  "membershipId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "decision" "ApprovalDecisionStatus" NOT NULL,
  "comment" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApprovalDecision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApprovalDecision_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalDecision_contentApproval_fkey" FOREIGN KEY ("organizationId", "contentApprovalId") REFERENCES "ContentApproval"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalDecision_membership_fkey" FOREIGN KEY ("organizationId", "membershipId") REFERENCES "Membership"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ApprovalDecision_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ApprovalDecision_organizationId_contentApprovalId_createdAt_idx" ON "ApprovalDecision"("organizationId", "contentApprovalId", "createdAt");