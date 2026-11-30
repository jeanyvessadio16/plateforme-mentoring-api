import { PublicProfileField } from '../../../generated/prisma/client.js';

/**
 * Champs du profil utilisateur (F02) visibles publiquement par défaut lorsque `isPublic = true`.
 * `NOM_COMPLET` (nom de famille intégral vs initiale) et `LOCALISATION` (quartier/adresse précise)
 * sont désactivés par défaut conformément au principe de minimisation des données (privacy by default).
 */
export const DEFAULT_PUBLIC_PROFILE_FIELDS: readonly PublicProfileField[] = [
  PublicProfileField.PHOTO,
  PublicProfileField.PAYS,
  PublicProfileField.VILLE,
  PublicProfileField.NIVEAU_ETUDE,
  PublicProfileField.SECTEUR_ACTIVITE,
  PublicProfileField.ANNEES_EXPERIENCE,
  PublicProfileField.COMPETENCES,
  PublicProfileField.CENTRES_INTERET,
  PublicProfileField.OBJECTIFS,
  PublicProfileField.LANGUES,
  PublicProfileField.DISPONIBILITE,
];

export interface PublicProfileFieldMetadata {
  field: PublicProfileField;
  label: string;
  description: string;
  defaultPublic: boolean;
}

/**
 * Catalogue descriptif des 13 champs configurables par l'utilisateur (F02),
 * exposé via `GET /api/v1/users/me/privacy` pour piloter l'interface de paramétrage.
 */
export const PUBLIC_PROFILE_FIELDS_CATALOG: readonly PublicProfileFieldMetadata[] = [
  {
    field: PublicProfileField.NOM_COMPLET,
    label: 'Nom de famille complet',
    description:
      'Afficher votre nom de famille complet au lieu de sa seule initiale (ex. « Diop » au lieu de « D. »).',
    defaultPublic: false,
  },
  {
    field: PublicProfileField.PHOTO,
    label: 'Photo de profil',
    description: 'Afficher votre avatar sur votre profil public.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.PAYS,
    label: 'Pays',
    description: 'Afficher votre pays de résidence.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.VILLE,
    label: 'Ville',
    description: 'Afficher votre ville de résidence.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.LOCALISATION,
    label: 'Localisation précise / quartier',
    description: 'Afficher votre quartier ou localisation complémentaire.',
    defaultPublic: false,
  },
  {
    field: PublicProfileField.NIVEAU_ETUDE,
    label: 'Formation / Niveau d’études',
    description: 'Afficher votre diplôme ou niveau de formation.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.SECTEUR_ACTIVITE,
    label: 'Secteur d’activité',
    description: 'Afficher votre secteur professionnel principal.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.ANNEES_EXPERIENCE,
    label: 'Années d’expérience',
    description: 'Afficher votre nombre d’années d’expérience professionnelle.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.COMPETENCES,
    label: 'Compétences',
    description: 'Afficher la liste de vos compétences clés.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.CENTRES_INTERET,
    label: 'Centres d’intérêt',
    description: 'Afficher vos centres d’intérêt.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.OBJECTIFS,
    label: 'Objectifs professionnels',
    description: 'Afficher vos objectifs d’accompagnement et de carrière.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.LANGUES,
    label: 'Langues parlées',
    description: 'Afficher les langues que vous maîtrisez.',
    defaultPublic: true,
  },
  {
    field: PublicProfileField.DISPONIBILITE,
    label: 'Disponibilité',
    description: 'Afficher vos créneaux ou modalités de disponibilité.',
    defaultPublic: true,
  },
];

/**
 * Champs personnels et sensibles qui ne peuvent JAMAIS être rendus publics (conformité RGPD & inclusion SDH).
 */
export const ALWAYS_PRIVATE_USER_FIELDS = [
  'email',
  'telephone',
  'age',
  'sexe',
  'milieuResidence',
  'situationHandicap',
  'cvUrl',
  'references',
] as const;

/**
 * Déduplique une sélection de champs publics tout en préservant l'ordre canonique du catalogue.
 */
export function normalizePublicProfileFields(
  fields: readonly PublicProfileField[],
): PublicProfileField[] {
  const selected = new Set(fields);
  return PUBLIC_PROFILE_FIELDS_CATALOG.map((item) => item.field).filter((field) =>
    selected.has(field),
  );
}
