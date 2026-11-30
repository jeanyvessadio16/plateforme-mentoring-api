-- Activation systématique du Row Level Security (RLS) sur toutes les tables exposées dans `public`
-- et révocation des accès directs PostgREST (`anon`, `authenticated`), l'API NestJS (Prisma)
-- étant l'unique passerelle applicative autorisée.

DO $$
DECLARE
  tbl TEXT;
  target_tables TEXT[] := ARRAY[
    '_prisma_migrations',
    'User',
    'UserProfile',
    'MentorProfile',
    'Diagnostic',
    'MatchingResult',
    'MatchingWeightConfig',
    'MentorshipRequest',
    'MentorshipProgram',
    'MentorshipGoal',
    'MentorshipTask',
    'MentorshipResource',
    'AvailabilitySlot',
    'MentorshipSession',
    'GoogleCalendarAccount',
    'Conversation',
    'Message',
    'MessageAttachment',
    'Masterclass',
    'MasterclassRegistration',
    'Opportunity',
    'OpportunityFavorite',
    'Notification',
    'Report'
  ];
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;';
  END IF;
END $$;
