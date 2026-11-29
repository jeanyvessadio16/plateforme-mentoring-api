-- AlterTable Masterclass (Google Calendar event tracking)
ALTER TABLE "Masterclass" ADD COLUMN IF NOT EXISTS "googleEventId" TEXT;
ALTER TABLE "Masterclass" ADD COLUMN IF NOT EXISTS "googleEventHtmlLink" TEXT;
ALTER TABLE "Masterclass" ADD COLUMN IF NOT EXISTS "googleCalendarOwnerId" TEXT;
