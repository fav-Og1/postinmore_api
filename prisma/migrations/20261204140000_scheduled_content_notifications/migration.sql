ALTER TYPE "NotificationType" ADD VALUE 'CONTENT_SCHEDULED';
ALTER TABLE "NotificationPreference" RENAME COLUMN "scheduledReminders" TO "contentScheduled";
