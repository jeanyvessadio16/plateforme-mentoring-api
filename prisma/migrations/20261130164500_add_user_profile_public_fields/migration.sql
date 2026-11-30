-- F02 : Sélection granulaire des informations publiques du profil utilisateur (`UserProfile.publicFields`)
-- Les champs sensibles (email, téléphone, âge, sexe, milieuResidence, situationHandicap, CV, références)
-- ne figurent volontairement pas dans l'énumération et restent strictement privés.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'PublicProfileField'
      AND n.nspname = 'public'
  ) THEN
    CREATE TYPE "public"."PublicProfileField" AS ENUM (
      'NOM_COMPLET',
      'PHOTO',
      'PAYS',
      'VILLE',
      'LOCALISATION',
      'NIVEAU_ETUDE',
      'SECTEUR_ACTIVITE',
      'ANNEES_EXPERIENCE',
      'COMPETENCES',
      'CENTRES_INTERET',
      'OBJECTIFS',
      'LANGUES',
      'DISPONIBILITE'
    );
  END IF;
END $$;

ALTER TABLE "public"."UserProfile"
  ADD COLUMN IF NOT EXISTS "publicFields" "public"."PublicProfileField"[] NOT NULL DEFAULT ARRAY[
    'PHOTO',
    'PAYS',
    'VILLE',
    'NIVEAU_ETUDE',
    'SECTEUR_ACTIVITE',
    'ANNEES_EXPERIENCE',
    'COMPETENCES',
    'CENTRES_INTERET',
    'OBJECTIFS',
    'LANGUES',
    'DISPONIBILITE'
  ]::"public"."PublicProfileField"[];
