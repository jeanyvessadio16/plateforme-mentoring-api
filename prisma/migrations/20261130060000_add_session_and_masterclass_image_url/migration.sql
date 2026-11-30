-- AlterTable: add optional visual imageUrl on MentorshipSession and Masterclass
ALTER TABLE "MentorshipSession" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
ALTER TABLE "Masterclass" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
