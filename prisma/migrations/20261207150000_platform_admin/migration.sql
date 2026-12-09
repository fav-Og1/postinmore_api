ALTER TABLE "User"
  ADD COLUMN "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "User_isPlatformAdmin_idx" ON "User"("isPlatformAdmin");
