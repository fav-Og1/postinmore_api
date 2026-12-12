-- DropIndex
DROP INDEX "PublishingJob_status_nextStatusCheckAt_idx";

-- AlterTable
ALTER TABLE "XPostCharge" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "XPostPurchase" ALTER COLUMN "id" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "MediaAsset_organizationId_uploadedById_status_createdAt_idx" ON "MediaAsset"("organizationId", "uploadedById", "status", "createdAt");

-- RenameForeignKey
ALTER TABLE "ApprovalDecision" RENAME CONSTRAINT "ApprovalDecision_contentApproval_fkey" TO "ApprovalDecision_organizationId_contentApprovalId_fkey";

-- RenameForeignKey
ALTER TABLE "ApprovalDecision" RENAME CONSTRAINT "ApprovalDecision_membership_fkey" TO "ApprovalDecision_organizationId_membershipId_fkey";

-- RenameForeignKey
ALTER TABLE "ApprovalReviewer" RENAME CONSTRAINT "ApprovalReviewer_membership_fkey" TO "ApprovalReviewer_organizationId_membershipId_fkey";

-- RenameForeignKey
ALTER TABLE "ApprovalReviewer" RENAME CONSTRAINT "ApprovalReviewer_policy_fkey" TO "ApprovalReviewer_organizationId_policyId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentApproval" RENAME CONSTRAINT "ContentApproval_content_fkey" TO "ContentApproval_organizationId_contentId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentApproval" RENAME CONSTRAINT "ContentApproval_version_fkey" TO "ContentApproval_organizationId_contentVersionId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentDestination" RENAME CONSTRAINT "ContentDestination_content_fkey" TO "ContentDestination_organizationId_contentId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentDestination" RENAME CONSTRAINT "ContentDestination_platformAccount_fkey" TO "ContentDestination_organizationId_platformAccountId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentMedia" RENAME CONSTRAINT "ContentMedia_content_fkey" TO "ContentMedia_organizationId_contentId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentMedia" RENAME CONSTRAINT "ContentMedia_media_fkey" TO "ContentMedia_organizationId_mediaAssetId_fkey";

-- RenameForeignKey
ALTER TABLE "ContentVersion" RENAME CONSTRAINT "ContentVersion_content_fkey" TO "ContentVersion_organizationId_contentId_fkey";

-- RenameForeignKey
ALTER TABLE "MediaVariant" RENAME CONSTRAINT "MediaVariant_mediaAsset_fkey" TO "MediaVariant_organizationId_mediaAssetId_fkey";

-- RenameForeignKey
ALTER TABLE "MemberPlatformConnection" RENAME CONSTRAINT "MemberPlatformConnection_account_fkey" TO "MemberPlatformConnection_organizationId_platformAccountId_fkey";

-- RenameForeignKey
ALTER TABLE "MemberPlatformConnection" RENAME CONSTRAINT "MemberPlatformConnection_user_fkey" TO "MemberPlatformConnection_userId_fkey";

-- RenameForeignKey
ALTER TABLE "PublishingAttempt" RENAME CONSTRAINT "PublishingAttempt_job_fkey" TO "PublishingAttempt_organizationId_publishingJobId_fkey";

-- RenameForeignKey
ALTER TABLE "PublishingJob" RENAME CONSTRAINT "PublishingJob_contentVersion_fkey" TO "PublishingJob_organizationId_contentVersionId_fkey";

-- RenameForeignKey
ALTER TABLE "PublishingJob" RENAME CONSTRAINT "PublishingJob_content_fkey" TO "PublishingJob_organizationId_contentId_fkey";

-- RenameForeignKey
ALTER TABLE "PublishingJob" RENAME CONSTRAINT "PublishingJob_platformAccount_fkey" TO "PublishingJob_organizationId_platformAccountId_fkey";

-- RenameIndex
ALTER INDEX "OutstandConnectionAttempt_expires_status_idx" RENAME TO "OutstandConnectionAttempt_expiresAt_status_idx";

-- RenameIndex
ALTER INDEX "OutstandConnectionAttempt_org_user_platform_status_expires_idx" RENAME TO "OutstandConnectionAttempt_organizationId_userId_platform_st_idx";

-- RenameIndex
ALTER INDEX "PaymentAuthorization_billingCustomerId_authorizationSignature_k" RENAME TO "PaymentAuthorization_billingCustomerId_authorizationSignatu_key";
