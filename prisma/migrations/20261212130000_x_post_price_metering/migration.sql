-- Existing balances represented standard post credits. Convert them to the
-- USD-microcredit ledger at the existing $0.015 + 3% standard post rate.
ALTER TABLE "XPostCharge"
  ADD COLUMN "amountUsdMicros" INTEGER NOT NULL DEFAULT 15450,
  ADD COLUMN "operation" VARCHAR(64) NOT NULL DEFAULT 'POST_WITHOUT_URL';

UPDATE "XPostWallet"
SET "availableCredits" = "availableCredits" * 15450;
