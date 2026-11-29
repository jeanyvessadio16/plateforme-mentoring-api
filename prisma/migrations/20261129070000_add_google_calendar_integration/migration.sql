-- CreateTable
CREATE TABLE IF NOT EXISTS "GoogleCalendarAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "googleEmail" TEXT,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "scope" TEXT,
    "tokenType" TEXT,
    "expiryDate" TIMESTAMP(3),
    "calendarId" TEXT NOT NULL DEFAULT 'primary',
    "isSyncActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleCalendarAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "GoogleCalendarAccount_userId_key" ON "GoogleCalendarAccount"("userId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'GoogleCalendarAccount_userId_fkey'
  ) THEN
    ALTER TABLE "GoogleCalendarAccount"
      ADD CONSTRAINT "GoogleCalendarAccount_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AlterTable MentorshipSession
ALTER TABLE "MentorshipSession" ADD COLUMN IF NOT EXISTS "googleEventId" TEXT;
ALTER TABLE "MentorshipSession" ADD COLUMN IF NOT EXISTS "googleEventHtmlLink" TEXT;
ALTER TABLE "MentorshipSession" ADD COLUMN IF NOT EXISTS "googleCalendarOwnerId" TEXT;
