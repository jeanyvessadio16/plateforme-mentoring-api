-- F08 : Commentaires de suivi sur les parcours de mentoring (`MentorshipComment`)
-- F11 : Ressources pédagogiques associées aux masterclasses (`MasterclassResource`)
-- Inclut indexation des clés étrangères et verrouillage RLS strict.

CREATE TABLE IF NOT EXISTS "public"."MentorshipComment" (
  "id" TEXT NOT NULL,
  "programId" TEXT NOT NULL,
  "goalId" TEXT,
  "taskId" TEXT,
  "authorId" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MentorshipComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "public"."MasterclassResource" (
  "id" TEXT NOT NULL,
  "masterclassId" TEXT NOT NULL,
  "titre" TEXT NOT NULL,
  "type" "public"."ResourceType" NOT NULL DEFAULT 'DOCUMENT',
  "url" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MasterclassResource_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "MentorshipComment_programId_createdAt_idx"
  ON "public"."MentorshipComment"("programId", "createdAt");
CREATE INDEX IF NOT EXISTS "MentorshipComment_goalId_idx"
  ON "public"."MentorshipComment"("goalId");
CREATE INDEX IF NOT EXISTS "MentorshipComment_taskId_idx"
  ON "public"."MentorshipComment"("taskId");
CREATE INDEX IF NOT EXISTS "MentorshipComment_authorId_idx"
  ON "public"."MentorshipComment"("authorId");
CREATE INDEX IF NOT EXISTS "MasterclassResource_masterclassId_idx"
  ON "public"."MasterclassResource"("masterclassId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MentorshipComment_programId_fkey'
  ) THEN
    ALTER TABLE "public"."MentorshipComment"
      ADD CONSTRAINT "MentorshipComment_programId_fkey"
      FOREIGN KEY ("programId") REFERENCES "public"."MentorshipProgram"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MentorshipComment_goalId_fkey'
  ) THEN
    ALTER TABLE "public"."MentorshipComment"
      ADD CONSTRAINT "MentorshipComment_goalId_fkey"
      FOREIGN KEY ("goalId") REFERENCES "public"."MentorshipGoal"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MentorshipComment_taskId_fkey'
  ) THEN
    ALTER TABLE "public"."MentorshipComment"
      ADD CONSTRAINT "MentorshipComment_taskId_fkey"
      FOREIGN KEY ("taskId") REFERENCES "public"."MentorshipTask"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MentorshipComment_authorId_fkey'
  ) THEN
    ALTER TABLE "public"."MentorshipComment"
      ADD CONSTRAINT "MentorshipComment_authorId_fkey"
      FOREIGN KEY ("authorId") REFERENCES "public"."User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MasterclassResource_masterclassId_fkey'
  ) THEN
    ALTER TABLE "public"."MasterclassResource"
      ADD CONSTRAINT "MasterclassResource_masterclassId_fkey"
      FOREIGN KEY ("masterclassId") REFERENCES "public"."Masterclass"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "public"."MentorshipComment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."MasterclassResource" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."MentorshipComment", "public"."MasterclassResource" FROM anon;';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE "public"."MentorshipComment", "public"."MasterclassResource" FROM authenticated;';
  END IF;
END $$;
