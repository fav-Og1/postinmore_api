ALTER TABLE "Content"
  ADD COLUMN "commitKey" VARCHAR(255),
  ADD COLUMN "commitAction" VARCHAR(24);

CREATE UNIQUE INDEX "Content_organizationId_createdById_commitKey_key"
  ON "Content"("organizationId", "createdById", "commitKey");
