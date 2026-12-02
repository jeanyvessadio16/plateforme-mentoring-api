import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { AccountStatus, type Prisma } from '../../generated/prisma/client.js';
import type { FilterRecommendationsDto } from './dto/filter-recommendations.dto.js';

export interface MatchingDetailScores {
  expertiseScore: number;
  objectiveScore: number;
  sectorScore: number;
  availabilityScore: number;
  languageScore: number;
  formatScore: number;
}

export interface RecommendationResult {
  mentorId: string;
  mentorProfileId: string;
  nom: string;
  prenom: string;
  photoUrl: string | null;
  pays?: string | null;
  ville?: string | null;
  fonction: string;
  organisation: string;
  anneesExperience: number;
  expertises: string[];
  secteurs: string[];
  langues: string[];
  publicsAccompagnes?: string[];
  typesMentoring: string;
  scoreTotal: number;
  detailsScores: MatchingDetailScores;
  justification: string;
}

interface DiagnosticForMatching {
  userId: string;
  situation?: string | null;
  objectifPrincipal: string;
  domaine: string;
  niveau: string;
  typeAccompagnement: string;
  competences: string[];
  besoins: string[];
  secteur: string;
  contraintes?: string[] | null;
  disponibilite: string;
  preferenceMentoring?: string | null;
  updatedAt?: Date;
  user: {
    pays?: string | null;
    langue?: string | null;
    profile?: {
      ville?: string | null;
      anneesExperience?: number | null;
      competences?: string[] | null;
      objectifs?: string[] | null;
      secteurActivite?: string | null;
      langues?: string[] | null;
    } | null;
  };
}

interface MentorSlotSummary {
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  specificDate: Date | null;
  isActive: boolean;
}

interface MentorForMatching {
  id: string;
  userId: string;
  fonction: string;
  organisation: string;
  anneesExperience: number;
  expertises: string[];
  secteurs: string[];
  langues: string[];
  publicsAccompagnes: string[];
  typesMentoring: string;
  disponibilites: string | null;
  biographie: string;
  photoUrl: string | null;
  user: {
    nom: string;
    prenom: string;
    pays?: string | null;
    profile?: {
      photoUrl?: string | null;
      ville?: string | null;
    } | null;
    availabilitySlots?: MentorSlotSummary[];
  };
}

interface CriteriaEvaluationContext {
  matchedSkills: string[];
  matchedTargetAudience: boolean;
  sameLocationLabel: string | null;
  commonLanguages: string[];
}

const DOMAIN_KEYWORDS: Record<string, string[]> = {
  numerique: [
    'numerique',
    'tech',
    'informatique',
    'logiciel',
    'web',
    'mobile',
    'data',
    'ia',
    'cybersecurite',
    'cloud',
    'telecom',
    'digital',
  ],
  agribusiness: [
    'agribusiness',
    'agriculture',
    'agroalimentaire',
    'agro',
    'elevage',
    'peche',
    'transformation',
    'rural',
  ],
  energie: [
    'energie',
    'solaire',
    'environnement',
    'climat',
    'renouvelable',
    'durable',
    'eau',
    'ecologie',
  ],
  services: [
    'service',
    'finance',
    'banque',
    'comptabilite',
    'gestion',
    'conseil',
    'marketing',
    'commerce',
    'logistique',
    'rh',
    'juridique',
  ],
  artisanat: [
    'artisanat',
    'industrie',
    'production',
    'textile',
    'mode',
    'mecanique',
    'btp',
    'manufacture',
  ],
};

const SITUATION_AUDIENCE_KEYWORDS: Record<string, string[]> = {
  etudiant: ['etudiant', 'jeune', 'diplome', 'universit', 'ecole', 'stagiaire', 'debutant'],
  en_recherche: ['recherche', 'emploi', 'insertion', 'jeune', 'diplome', 'candidat'],
  port_projet: [
    'porteur',
    'entrepreneur',
    'startup',
    'fondateur',
    'entreprise',
    'projet',
    'pme',
    'femmes entrepreneures',
  ],
  reconversion: ['reconversion', 'transition', 'professionnel', 'adulte', 'salarie'],
  salarie: ['salarie', 'professionnel', 'cadre', 'manager', 'dirigeant', 'leadership'],
};

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  // Poids par défaut issus du cahier des charges (F05 — p. 9)
  private readonly DEFAULT_WEIGHTS = {
    expertise: 0.3,
    objective: 0.25,
    sector: 0.15,
    availability: 0.1,
    language: 0.1,
    format: 0.1,
  };

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Calcule et enregistre les recommandations de mentors pour un bénéficiaire (F05)
   */
  async computeMatchingForUser(userId: string): Promise<RecommendationResult[]> {
    this.logger.log(`Calcul du matching algorithmique pour l'utilisateur ${userId}`);

    const diagnostic = await this.prisma.diagnostic.findUnique({
      where: { userId },
      include: {
        user: {
          include: {
            profile: true,
          },
        },
      },
    });

    if (!diagnostic || !diagnostic.isCompleted) {
      this.logger.warn(`Diagnostic incomplet ou introuvable pour l'utilisateur ${userId}`);
      return [];
    }

    const mentors = await this.prisma.mentorProfile.findMany({
      where: {
        userId: { not: userId },
        statutValidation: AccountStatus.ACTIVE,
        isAvailable: true,
        user: {
          statutCompte: AccountStatus.ACTIVE,
        },
      },
      include: {
        user: {
          include: {
            profile: true,
            availabilitySlots: {
              where: { isActive: true },
              select: {
                dayOfWeek: true,
                startTime: true,
                endTime: true,
                specificDate: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!mentors || mentors.length === 0) {
      this.logger.log('Aucun mentor actif disponible pour le matching pour le moment.');
      return [];
    }

    const userLangues = diagnostic.user.profile?.langues?.length
      ? diagnostic.user.profile.langues
      : [diagnostic.user.langue || 'fr'];

    const weightConfig = await this.prisma.matchingWeightConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });
    const weights = weightConfig
      ? {
          expertise: weightConfig.expertiseWeight,
          objective: weightConfig.objectiveWeight,
          sector: weightConfig.sectorWeight,
          availability: weightConfig.availabilityWeight,
          language: weightConfig.languageWeight,
          format: weightConfig.formatWeight,
        }
      : this.DEFAULT_WEIGHTS;

    const recommendations: RecommendationResult[] = [];
    const upsertOperations = [];

    for (const mentor of mentors) {
      const { scores: details, context } = this.calculateCriteriaScores(
        diagnostic,
        mentor,
        userLangues,
      );

      const scoreTotal = Number(
        (
          details.expertiseScore * weights.expertise +
          details.objectiveScore * weights.objective +
          details.sectorScore * weights.sector +
          details.availabilityScore * weights.availability +
          details.languageScore * weights.language +
          details.formatScore * weights.format
        ).toFixed(1),
      );

      const justification = this.generateJustification(
        scoreTotal,
        details,
        mentor,
        context,
      );

      const detailsJson: Prisma.InputJsonObject = {
        expertiseScore: details.expertiseScore,
        objectiveScore: details.objectiveScore,
        sectorScore: details.sectorScore,
        availabilityScore: details.availabilityScore,
        languageScore: details.languageScore,
        formatScore: details.formatScore,
      };

      recommendations.push({
        mentorId: mentor.userId,
        mentorProfileId: mentor.id,
        nom: mentor.user.nom,
        prenom: mentor.user.prenom,
        photoUrl: mentor.photoUrl || mentor.user.profile?.photoUrl || null,
        pays: mentor.user.pays ?? null,
        ville: mentor.user.profile?.ville ?? null,
        fonction: mentor.fonction,
        organisation: mentor.organisation,
        anneesExperience: mentor.anneesExperience,
        expertises: mentor.expertises,
        secteurs: mentor.secteurs,
        langues: mentor.langues,
        publicsAccompagnes: mentor.publicsAccompagnes,
        typesMentoring: mentor.typesMentoring,
        scoreTotal,
        detailsScores: details,
        justification,
      });

      upsertOperations.push(
        this.prisma.matchingResult.upsert({
          where: {
            menteeId_mentorId: {
              menteeId: userId,
              mentorId: mentor.id,
            },
          },
          create: {
            menteeId: userId,
            mentorId: mentor.id,
            scoreTotal,
            detailsScores: detailsJson,
            justification,
          },
          update: {
            scoreTotal,
            detailsScores: detailsJson,
            justification,
            createdAt: new Date(),
          },
        }),
      );
    }

    if (upsertOperations.length > 0) {
      await this.prisma.$transaction(upsertOperations);
    }

    recommendations.sort((a, b) => b.scoreTotal - a.scoreTotal);

    this.logger.log(
      `Matching terminé pour ${userId} : ${recommendations.length} mentors évalués. Meilleur score: ${recommendations[0]?.scoreTotal}%`,
    );

    return recommendations;
  }

  /**
   * Récupère les recommandations existantes ou déclenche automatiquement un recalcul
   * si le cache est absent ou obsolète (nouveau mentor validé, pondérations admin modifiées
   * ou diagnostic mis à jour), avec prise en charge de filtres optionnels (F05).
   */
  async getRecommendations(
    userId: string,
    filter?: FilterRecommendationsDto,
  ): Promise<RecommendationResult[]> {
    const activeMentorWhere = {
      userId: { not: userId },
      statutValidation: AccountStatus.ACTIVE,
      isAvailable: true,
      user: {
        statutCompte: AccountStatus.ACTIVE,
      },
    };

    const [savedResults, activeMentorsCount, weightConfig, diagnostic] =
      await Promise.all([
        this.prisma.matchingResult.findMany({
          where: {
            menteeId: userId,
            mentor: {
              statutValidation: AccountStatus.ACTIVE,
              isAvailable: true,
              user: {
                statutCompte: AccountStatus.ACTIVE,
              },
            },
          },
          include: {
            mentor: {
              include: {
                user: {
                  include: {
                    profile: true,
                  },
                },
              },
            },
          },
          orderBy: { scoreTotal: 'desc' },
          take: 20,
        }),
        typeof this.prisma.mentorProfile?.count === 'function'
          ? this.prisma.mentorProfile.count({ where: activeMentorWhere })
          : Promise.resolve<number | null>(null),
        typeof this.prisma.matchingWeightConfig?.findFirst === 'function'
          ? this.prisma.matchingWeightConfig.findFirst({
              orderBy: { updatedAt: 'desc' },
            })
          : Promise.resolve(null),
        typeof this.prisma.diagnostic?.findUnique === 'function'
          ? this.prisma.diagnostic.findUnique({
              where: { userId },
              select: { isCompleted: true, updatedAt: true },
            })
          : Promise.resolve(null),
      ]);

    const filteredSaved = savedResults.filter(
      (item) => item.mentor.userId !== userId,
    );

    const oldestCacheDate = filteredSaved.reduce<Date | null>((oldest, item) => {
      if (!item.createdAt) return oldest;
      const d = item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt);
      return !oldest || d < oldest ? d : oldest;
    }, null);

    const weightsUpdatedSinceCache = Boolean(
      weightConfig?.updatedAt &&
        oldestCacheDate &&
        new Date(weightConfig.updatedAt) > oldestCacheDate,
    );
    const diagnosticUpdatedSinceCache = Boolean(
      diagnostic?.updatedAt &&
        oldestCacheDate &&
        new Date(diagnostic.updatedAt) > oldestCacheDate,
    );
    const missingNewMentorsInCache = Boolean(
      typeof activeMentorsCount === 'number' &&
        activeMentorsCount > 0 &&
        filteredSaved.length < Math.min(activeMentorsCount, 20),
    );

    const shouldRecompute =
      filteredSaved.length === 0 ||
      weightsUpdatedSinceCache ||
      diagnosticUpdatedSinceCache ||
      missingNewMentorsInCache;

    const rawList: RecommendationResult[] = shouldRecompute
      ? await this.computeMatchingForUser(userId)
      : filteredSaved.map((r) => ({
          mentorId: r.mentor.userId,
          mentorProfileId: r.mentor.id,
          nom: r.mentor.user.nom,
          prenom: r.mentor.user.prenom,
          photoUrl:
            r.mentor.photoUrl || r.mentor.user.profile?.photoUrl || null,
          pays: r.mentor.user.pays ?? null,
          ville: r.mentor.user.profile?.ville ?? null,
          fonction: r.mentor.fonction,
          organisation: r.mentor.organisation,
          anneesExperience: r.mentor.anneesExperience,
          expertises: r.mentor.expertises,
          secteurs: r.mentor.secteurs,
          langues: r.mentor.langues,
          publicsAccompagnes: r.mentor.publicsAccompagnes,
          typesMentoring: r.mentor.typesMentoring,
          scoreTotal: r.scoreTotal,
          detailsScores: r.detailsScores as unknown as MatchingDetailScores,
          justification: r.justification,
        }));

    if (!filter) {
      return rawList;
    }

    return rawList.filter((item) => {
      if (filter.minScore !== undefined && item.scoreTotal < filter.minScore) {
        return false;
      }
      if (filter.secteur) {
        const needle = this.normalizeText(filter.secteur);
        if (
          !item.secteurs.some((s) => this.normalizeText(s).includes(needle))
        ) {
          return false;
        }
      }
      if (filter.langue) {
        const targetLang = this.normalizeLanguage(filter.langue);
        if (
          !item.langues.some((l) => this.normalizeLanguage(l) === targetLang)
        ) {
          return false;
        }
      }
      if (
        filter.typesMentoring &&
        item.typesMentoring !== filter.typesMentoring &&
        item.typesMentoring !== 'LES_DEUX'
      ) {
        return false;
      }
      return true;
    });
  }

  /**
   * Calcul des sous-scores sur l'ensemble des critères F05 du cahier des charges :
   * 1. Expertise & Expérience (30 %)
   * 2. Objectif, Problématique & Public cible (25 %)
   * 3. Secteur & Domaine (15 %)
   * 4. Disponibilités déclarées & créneaux Agenda réels (10 %)
   * 5. Langues communes (10 %)
   * 6. Format de mentoring, Canal & Localisation géographique (10 %)
   */
  private calculateCriteriaScores(
    diagnostic: DiagnosticForMatching,
    mentor: MentorForMatching,
    userLangues: string[],
  ): { scores: MatchingDetailScores; context: CriteriaEvaluationContext } {
    // 1. Expertise & Expérience (30%)
    const rawTargetSkills = Array.from(
      new Set([
        ...(diagnostic.competences || []),
        ...(diagnostic.besoins || []),
        ...(diagnostic.user.profile?.competences || []),
      ]),
    );
    const targetSkills = rawTargetSkills
      .map((s) => this.normalizeText(s))
      .filter(Boolean);

    const mentorSkillsNormalized = (mentor.expertises || []).map((e) => ({
      raw: e,
      norm: this.normalizeText(e),
    }));

    const matchedSkillLabels = new Set<string>();
    let expertiseMatches = 0;
    for (const skill of targetSkills) {
      const hit = mentorSkillsNormalized.find(
        (ms) => ms.norm.includes(skill) || skill.includes(ms.norm),
      );
      if (hit) {
        expertiseMatches++;
        matchedSkillLabels.add(hit.raw);
      }
    }

    const skillBaseScore =
      targetSkills.length > 0
        ? Math.min(
            100,
            Math.round(
              (expertiseMatches / Math.max(1, targetSkills.length * 0.5)) * 88,
            ),
          )
        : 50;

    // Bonus d'expérience calibré selon le niveau du bénéficiaire
    const diagLevel = this.normalizeText(diagnostic.niveau || '');
    const menteeYears = diagnostic.user.profile?.anneesExperience ?? 0;
    const mentorYears = mentor.anneesExperience ?? 0;
    let experienceBonus = 0;
    if (diagLevel.includes('avance')) {
      experienceBonus = mentorYears >= 7 ? 15 : mentorYears >= 4 ? 8 : 0;
    } else if (diagLevel.includes('intermediaire')) {
      experienceBonus = mentorYears >= 4 ? 15 : mentorYears >= 2 ? 10 : 4;
    } else {
      experienceBonus = mentorYears >= 2 ? 15 : mentorYears >= 1 ? 10 : 5;
    }
    if (menteeYears > 0 && mentorYears <= menteeYears) {
      experienceBonus = Math.max(0, experienceBonus - 6);
    }

    const expertiseScore =
      expertiseMatches > 0
        ? Math.min(100, skillBaseScore + experienceBonus)
        : Math.min(60, Math.round(skillBaseScore * 0.5) + experienceBonus);

    // 2. Objectif principal, Problématique & Public cible (25%)
    const objText = this.normalizeText(
      [
        diagnostic.objectifPrincipal,
        diagnostic.domaine,
        ...(diagnostic.besoins || []),
        ...(diagnostic.user.profile?.objectifs || []),
      ].join(' '),
    );
    const mentorBioAndRole = this.normalizeText(
      `${mentor.fonction} ${mentor.biographie} ${(mentor.publicsAccompagnes || []).join(' ')}`,
    );

    let objScore = 35;
    if (
      mentorSkillsNormalized.some(
        (ms) => ms.norm.length >= 3 && objText.includes(ms.norm),
      )
    ) {
      objScore += 30;
    }
    const normDomaine = this.normalizeText(diagnostic.domaine || '');
    if (
      (normDomaine && mentorBioAndRole.includes(normDomaine)) ||
      (diagLevel && mentorBioAndRole.includes(diagLevel))
    ) {
      objScore += 15;
    }

    // Adéquation du public accompagné avec la situation du bénéficiaire
    const normSituation = this.normalizeText(diagnostic.situation || '');
    const audienceKeywords = SITUATION_AUDIENCE_KEYWORDS[normSituation] || [];
    const mentorAudiencesNorm = this.normalizeText(
      (mentor.publicsAccompagnes || []).join(' '),
    );
    const matchedTargetAudience = audienceKeywords.some(
      (kw) =>
        mentorAudiencesNorm.includes(kw) || mentorBioAndRole.includes(kw),
    );
    if (matchedTargetAudience) {
      objScore += 20;
    }
    const objectiveScore = Math.min(100, objScore);

    // 3. Secteur d'activité & Domaine (15%)
    const diagSecteur = this.normalizeText(
      diagnostic.secteur || diagnostic.user.profile?.secteurActivite || '',
    );
    const mentorSecteurs = (mentor.secteurs || []).map((s) =>
      this.normalizeText(s),
    );
    const domainKeywords = DOMAIN_KEYWORDS[normDomaine] || [];

    let sectorScore = 30;
    if (
      diagSecteur &&
      mentorSecteurs.some(
        (ms) => ms.includes(diagSecteur) || diagSecteur.includes(ms),
      )
    ) {
      sectorScore = 100;
    } else if (
      (normDomaine &&
        mentorSecteurs.some(
          (ms) => ms.includes(normDomaine) || normDomaine.includes(ms),
        )) ||
      mentorSecteurs.some((ms) =>
        domainKeywords.some((kw) => ms.includes(kw)),
      )
    ) {
      sectorScore = 80;
    } else if (diagSecteur && mentorBioAndRole.includes(diagSecteur)) {
      sectorScore = 60;
    }

    // 4. Disponibilité temporelle & Créneaux réels (10%)
    const diagDisp = this.normalizeText(diagnostic.disponibilite || '');
    const mentorDisp = this.normalizeText(mentor.disponibilites || '');
    const slots = mentor.user.availabilitySlots || [];

    const hasWeekdaySlot = slots.some((slot) => {
      if (!slot.isActive) return false;
      if (slot.dayOfWeek !== null) {
        return slot.dayOfWeek >= 1 && slot.dayOfWeek <= 5;
      }
      if (slot.specificDate) {
        const day = new Date(slot.specificDate).getUTCDay();
        return day >= 1 && day <= 5;
      }
      return false;
    });
    const hasWeekendSlot = slots.some((slot) => {
      if (!slot.isActive) return false;
      if (slot.dayOfWeek !== null) {
        return slot.dayOfWeek === 0 || slot.dayOfWeek === 6;
      }
      if (slot.specificDate) {
        const day = new Date(slot.specificDate).getUTCDay();
        return day === 0 || day === 6;
      }
      return false;
    });
    const hasEveningSlot = slots.some(
      (slot) =>
        slot.isActive &&
        (slot.startTime >= '17:00' || slot.endTime >= '18:00'),
    );

    let availabilityScore = 60;
    if (diagDisp.includes('flexible') || mentorDisp.includes('flexible')) {
      availabilityScore = 100;
    } else if (
      (diagDisp.includes('soir') &&
        (mentorDisp.includes('soir') || hasEveningSlot)) ||
      (diagDisp.includes('weekend') &&
        (mentorDisp.includes('weekend') || hasWeekendSlot)) ||
      (diagDisp.includes('semaine') &&
        (mentorDisp.includes('semaine') || hasWeekdaySlot))
    ) {
      availabilityScore = slots.length > 0 ? 100 : 95;
    } else if (slots.length > 0) {
      availabilityScore = 75;
    }

    // 5. Langues communes (10%)
    const mentorLanguesNorm = (mentor.langues || []).map((l) => ({
      raw: l,
      norm: this.normalizeLanguage(l),
    }));
    const normalizedUserLangs = userLangues.map((l) =>
      this.normalizeLanguage(l),
    );
    const commonLanguages = mentorLanguesNorm
      .filter((ml) => normalizedUserLangs.includes(ml.norm))
      .map((ml) => ml.raw);
    const languageScore = commonLanguages.length > 0 ? 100 : 20;

    // 6. Format d'accompagnement, Canal & Localisation (10%)
    const diagFormat = (diagnostic.typeAccompagnement || '').toUpperCase();
    const mentorFormat = (mentor.typesMentoring || '').toUpperCase();
    let baseFormatScore = 50;
    if (mentorFormat === 'LES_DEUX' || mentorFormat === diagFormat) {
      baseFormatScore = 100;
    } else if (diagFormat === 'LES_DEUX') {
      baseFormatScore = 80;
    }

    const prefChannel = this.normalizeText(
      diagnostic.preferenceMentoring || '',
    );
    const menteeCountry = this.normalizeText(diagnostic.user.pays || '');
    const mentorCountry = this.normalizeText(mentor.user.pays || '');
    const menteeCity = this.normalizeText(diagnostic.user.profile?.ville || '');
    const mentorCity = this.normalizeText(mentor.user.profile?.ville || '');

    let sameLocationLabel: string | null = null;
    if (menteeCity && mentorCity && menteeCity === mentorCity) {
      sameLocationLabel = mentor.user.profile?.ville || null;
    } else if (menteeCountry && mentorCountry && menteeCountry === mentorCountry) {
      sameLocationLabel = mentor.user.pays || null;
    }

    let formatScore = baseFormatScore;
    if (prefChannel === 'presentiel' || prefChannel === 'hybride') {
      let locationScore = 65;
      if (menteeCity && mentorCity && menteeCity === mentorCity) {
        locationScore = 100;
      } else if (
        menteeCountry &&
        mentorCountry &&
        menteeCountry === mentorCountry
      ) {
        locationScore = 85;
      } else if (menteeCountry && mentorCountry && menteeCountry !== mentorCountry) {
        locationScore = prefChannel === 'presentiel' ? 35 : 65;
      }
      formatScore = Math.round(baseFormatScore * 0.7 + locationScore * 0.3);
    }

    return {
      scores: {
        expertiseScore,
        objectiveScore,
        sectorScore,
        availabilityScore,
        languageScore,
        formatScore,
      },
      context: {
        matchedSkills: Array.from(matchedSkillLabels),
        matchedTargetAudience,
        sameLocationLabel,
        commonLanguages,
      },
    };
  }

  /**
   * Génère une justification explicite conforme au cahier des charges F05 (p. 9)
   */
  private generateJustification(
    scoreTotal: number,
    details: MatchingDetailScores,
    mentor: MentorForMatching,
    context: CriteriaEvaluationContext,
  ): string {
    const prefix =
      scoreTotal >= 80
        ? 'Correspondance très forte'
        : scoreTotal >= 65
          ? 'Correspondance forte'
          : 'Correspondance pertinente';

    const reasons: string[] = [];

    if (context.matchedSkills.length > 0) {
      reasons.push(
        `expertise en ${context.matchedSkills.slice(0, 3).join(', ')}`,
      );
    } else if (details.expertiseScore >= 75 && mentor.expertises.length > 0) {
      reasons.push(
        `compétences clés (${mentor.expertises.slice(0, 2).join(', ')})`,
      );
    }

    if (details.sectorScore >= 75) {
      reasons.push(
        `${mentor.anneesExperience} ans d'expérience dans votre secteur (${mentor.secteurs[0] || mentor.organisation})`,
      );
    } else if (mentor.anneesExperience >= 5) {
      reasons.push(`${mentor.anneesExperience} ans d'expérience`);
    }

    if (context.matchedTargetAudience) {
      reasons.push('habitude d’accompagner votre profil');
    }

    if (details.formatScore >= 90) {
      reasons.push(
        context.sameLocationLabel
          ? `format aligné (${context.sameLocationLabel})`
          : 'format de mentoring aligné',
      );
    } else if (details.availabilityScore >= 85) {
      reasons.push('créneaux compatibles');
    }

    if (reasons.length === 0) {
      return `${prefix} : ${mentor.fonction} chez ${mentor.organisation} (${mentor.anneesExperience} ans d'expérience).`;
    }

    return `${prefix} : ${reasons.join(' + ')}.`;
  }

  private normalizeText(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /**
   * Normalise les codes et libellés de langues (ex: 'Français' -> 'fr', 'Wolof' -> 'wo')
   */
  private normalizeLanguage(lang: string): string {
    const normalized = this.normalizeText(lang);
    const aliasMap: Record<string, string> = {
      fr: 'fr',
      francais: 'fr',
      french: 'fr',
      en: 'en',
      anglais: 'en',
      english: 'en',
      wo: 'wo',
      wolof: 'wo',
      ar: 'ar',
      arabe: 'ar',
      arabic: 'ar',
      pt: 'pt',
      portugais: 'pt',
      portuguese: 'pt',
      es: 'es',
      espagnol: 'es',
      spanish: 'es',
      pu: 'pu',
      pulaar: 'pu',
      peul: 'pu',
      sr: 'sr',
      serere: 'sr',
      bm: 'bm',
      bambara: 'bm',
    };
    return aliasMap[normalized] ?? normalized;
  }
}
