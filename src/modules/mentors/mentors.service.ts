import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  PRIVATE_DOCUMENTS_BUCKET,
  SupabaseService,
} from '../../core/supabase/supabase.service.js';
import { ApplyMentorDto } from './dto/apply-mentor.dto.js';
import { FilterMentorsDto } from './dto/filter-mentors.dto.js';
import { UpdateMentorProfileDto } from './dto/update-mentor-profile.dto.js';
import {
  AccountStatus,
  MentorshipType,
  UserRole,
} from '../../generated/prisma/client.js';

@Injectable()
export class MentorsService {
  private readonly PUBLIC_MENTOR_SELECT = {
    id: true,
    userId: true,
    fonction: true,
    organisation: true,
    anneesExperience: true,
    expertises: true,
    secteurs: true,
    langues: true,
    publicsAccompagnes: true,
    typesMentoring: true,
    disponibilites: true,
    biographie: true,
    photoUrl: true,
    linkedinUrl: true,
    statutValidation: true,
    isAvailable: true,
    verifiedAt: true,
    createdAt: true,
    updatedAt: true,
    user: {
      select: {
        id: true,
        nom: true,
        prenom: true,
        pays: true,
        role: true,
        statutCompte: true,
        profile: {
          select: {
            ville: true,
          },
        },
      },
    },
  };

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly supabaseService?: SupabaseService,
  ) { }

  private async resolveNextCvPath(
    userId: string,
    cvBase64?: string,
    cvUrl?: string | null,
  ): Promise<string | null | undefined> {
    if (cvBase64?.trim()) {
      if (!this.supabaseService) {
        throw new BadRequestException(
          'Le service de stockage des documents est indisponible.',
        );
      }
      return this.supabaseService.uploadValidatedPrivatePdf(
        cvBase64,
        `cvs/${userId}`,
      );
    }
    if (cvUrl !== undefined) {
      return cvUrl?.trim() || null;
    }
    return undefined;
  }

  /**
   * Soumission ou mise à jour d'une candidature mentor (F03)
   */
  async apply(userId: string, dto: ApplyMentorDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { mentorProfile: true },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    if (user.role === UserRole.EXPERT || user.role === UserRole.PARTENAIRE) {
      throw new ForbiddenException(
        'Ce type de compte ne peut pas être converti via cette route.',
      );
    }

    const nextCvUrl = await this.resolveNextCvPath(
      userId,
      dto.cvBase64,
      dto.cvUrl,
    );

    // Création ou mise à jour du profil mentor (toujours soumis à validation administrative)
    const mentorProfile = await this.prisma.mentorProfile.upsert({
      where: { userId },
      create: {
        userId,
        fonction: dto.fonction,
        organisation: dto.organisation,
        anneesExperience: dto.anneesExperience,
        expertises: dto.expertises,
        secteurs: dto.secteurs,
        langues: dto.langues,
        publicsAccompagnes: dto.publicsAccompagnes,
        typesMentoring: dto.typesMentoring,
        disponibilites: dto.disponibilites,
        biographie: dto.biographie,
        photoUrl: dto.photoUrl,
        cvUrl: nextCvUrl ?? null,
        linkedinUrl: dto.linkedinUrl,
        references: dto.references,
        statutValidation: AccountStatus.PENDING,
        isAvailable: false,
      },
      update: {
        fonction: dto.fonction,
        organisation: dto.organisation,
        anneesExperience: dto.anneesExperience,
        expertises: dto.expertises,
        secteurs: dto.secteurs,
        langues: dto.langues,
        publicsAccompagnes: dto.publicsAccompagnes,
        typesMentoring: dto.typesMentoring,
        disponibilites: dto.disponibilites,
        biographie: dto.biographie,
        photoUrl: dto.photoUrl,
        ...(nextCvUrl !== undefined ? { cvUrl: nextCvUrl } : {}),
        linkedinUrl: dto.linkedinUrl,
        references: dto.references,
        statutValidation: AccountStatus.PENDING,
        isAvailable: false,
      },
    });

    if (
      nextCvUrl !== undefined &&
      user.mentorProfile?.cvUrl &&
      user.mentorProfile.cvUrl !== nextCvUrl &&
      this.supabaseService
    ) {
      await this.supabaseService.removeOwnedPrivateDocumentBestEffort(
        user.mentorProfile.cvUrl,
        `cvs/${userId}`,
      );
    }

    // Mettre à jour le rôle de l'utilisateur en MENTOR si ce n'est pas déjà le cas
    if (user.role !== UserRole.MENTOR && user.role !== UserRole.ADMIN) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          role: UserRole.MENTOR,
          statutCompte: AccountStatus.PENDING,
        },
      });
    }

    return {
      message: 'Votre candidature mentor a été enregistrée et est en cours d’examen par l’équipe d’administration.',
      mentorProfile,
    };
  }

  /**
   * Récupère le profil mentor de l'utilisateur connecté
   */
  async getMyMentorProfile(userId: string) {
    const mentorProfile = await this.prisma.mentorProfile.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            nom: true,
            prenom: true,
            email: true,
            pays: true,
            statutCompte: true,
          },
        },
      },
    });

    if (!mentorProfile) {
      throw new NotFoundException('Profil mentor non trouvé pour cet utilisateur.');
    }

    let signedCvUrl: string | null = null;
    if (mentorProfile.cvUrl && this.supabaseService) {
      if (/^https?:\/\//i.test(mentorProfile.cvUrl)) {
        signedCvUrl = mentorProfile.cvUrl;
      } else {
        signedCvUrl = await this.supabaseService.createSignedUrl(
          PRIVATE_DOCUMENTS_BUCKET,
          mentorProfile.cvUrl,
          3600,
        );
      }
    }

    return {
      ...mentorProfile,
      signedCvUrl,
    };
  }

  /**
   * Suspendre ou réactiver temporairement sa disponibilité (F03)
   */
  async updateAvailability(userId: string, isAvailable: boolean) {
    const mentorProfile = await this.prisma.mentorProfile.findUnique({
      where: { userId },
    });

    if (!mentorProfile) {
      throw new NotFoundException('Profil mentor non trouvé.');
    }

    return this.prisma.mentorProfile.update({
      where: { userId },
      data: { isAvailable },
    });
  }

  /**
   * Mise à jour partielle du profil mentor / expert existant sans réinitialiser statutValidation
   */
  async updateMyMentorProfile(userId: string, dto: UpdateMentorProfileDto) {
    const existing = await this.prisma.mentorProfile.findUnique({
      where: { userId },
    });

    const nextCvUrl = await this.resolveNextCvPath(
      userId,
      dto.cvBase64,
      dto.cvUrl,
    );

    if (!existing) {
      return this.prisma.mentorProfile.create({
        data: {
          userId,
          fonction: dto.fonction ?? 'Mentor',
          organisation: dto.organisation ?? '',
          anneesExperience: dto.anneesExperience ?? 0,
          expertises: dto.expertises ?? [],
          secteurs: dto.secteurs ?? [],
          langues: dto.langues ?? ['Français'],
          publicsAccompagnes: dto.publicsAccompagnes ?? [],
          typesMentoring: dto.typesMentoring ?? MentorshipType.INDIVIDUEL,
          disponibilites: dto.disponibilites ?? null,
          biographie: dto.biographie ?? '',
          photoUrl: dto.photoUrl ?? null,
          cvUrl: nextCvUrl ?? null,
          linkedinUrl: dto.linkedinUrl ?? null,
          references: dto.references ?? null,
          statutValidation: AccountStatus.PENDING,
          isAvailable: false,
        },
      });
    }

    const updated = await this.prisma.mentorProfile.update({
      where: { userId },
      data: {
        ...(dto.fonction !== undefined ? { fonction: dto.fonction } : {}),
        ...(dto.organisation !== undefined ? { organisation: dto.organisation } : {}),
        ...(dto.anneesExperience !== undefined
          ? { anneesExperience: dto.anneesExperience }
          : {}),
        ...(dto.expertises !== undefined ? { expertises: dto.expertises } : {}),
        ...(dto.secteurs !== undefined ? { secteurs: dto.secteurs } : {}),
        ...(dto.langues !== undefined ? { langues: dto.langues } : {}),
        ...(dto.publicsAccompagnes !== undefined
          ? { publicsAccompagnes: dto.publicsAccompagnes }
          : {}),
        ...(dto.typesMentoring !== undefined
          ? { typesMentoring: dto.typesMentoring }
          : {}),
        ...(dto.disponibilites !== undefined
          ? { disponibilites: dto.disponibilites }
          : {}),
        ...(dto.biographie !== undefined ? { biographie: dto.biographie } : {}),
        ...(dto.photoUrl !== undefined ? { photoUrl: dto.photoUrl } : {}),
        ...(nextCvUrl !== undefined ? { cvUrl: nextCvUrl } : {}),
        ...(dto.linkedinUrl !== undefined ? { linkedinUrl: dto.linkedinUrl } : {}),
        ...(dto.references !== undefined ? { references: dto.references } : {}),
      },
    });

    if (
      nextCvUrl !== undefined &&
      existing.cvUrl &&
      existing.cvUrl !== nextCvUrl &&
      this.supabaseService
    ) {
      await this.supabaseService.removeOwnedPrivateDocumentBestEffort(
        existing.cvUrl,
        `cvs/${userId}`,
      );
    }

    return updated;
  }

  async uploadMyCv(userId: string, cvBase64: string) {
    if (!this.supabaseService) {
      throw new BadRequestException(
        'Le service de stockage des documents est indisponible.',
      );
    }

    const existing = await this.prisma.mentorProfile.findUnique({
      where: { userId },
    });
    if (!existing) {
      throw new NotFoundException(
        'Veuillez d’abord initialiser votre profil mentor ou expert.',
      );
    }

    const storagePath = await this.supabaseService.uploadValidatedPrivatePdf(
      cvBase64,
      `cvs/${userId}`,
    );

    const updated = await this.prisma.mentorProfile.update({
      where: { userId },
      data: { cvUrl: storagePath },
    });

    if (existing.cvUrl && existing.cvUrl !== storagePath) {
      await this.supabaseService.removeOwnedPrivateDocumentBestEffort(
        existing.cvUrl,
        `cvs/${userId}`,
      );
    }

    const signedCvUrl = await this.supabaseService.createSignedUrl(
      PRIVATE_DOCUMENTS_BUCKET,
      storagePath,
      3600,
    );

    return {
      message: 'CV PDF téléversé avec succès.',
      cvUrl: updated.cvUrl,
      signedCvUrl,
    };
  }

  async deleteMyCv(userId: string) {
    const existing = await this.prisma.mentorProfile.findUnique({
      where: { userId },
    });
    if (!existing) {
      throw new NotFoundException('Profil mentor non trouvé.');
    }

    if (existing.cvUrl && this.supabaseService) {
      await this.supabaseService.removeOwnedPrivateDocumentBestEffort(
        existing.cvUrl,
        `cvs/${userId}`,
      );
    }

    await this.prisma.mentorProfile.update({
      where: { userId },
      data: { cvUrl: null },
    });

    return { message: 'CV supprimé avec succès.' };
  }

  private normalizeLanguage(lang: string): string {
    const normalized = lang.trim().toLowerCase();
    const aliasMap: Record<string, string> = {
      fr: 'fr',
      français: 'fr',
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
    };
    return aliasMap[normalized] ?? normalized;
  }

  /**
   * Moteur de recherche et catalogue des mentors validés (F06)
   * Règle métier : seuls les mentors avec statutValidation: ACTIVE et isAvailable: true sont visibles.
   */
  async findMentors(filter: FilterMentorsDto) {
    const page = filter.page || 1;
    const limit = filter.limit || 10;
    const skip = (page - 1) * limit;

    const where: any = {
      statutValidation: AccountStatus.ACTIVE,
      isAvailable: true,
      user: {
        statutCompte: AccountStatus.ACTIVE,
        role: { in: [UserRole.MENTOR, UserRole.EXPERT] },
      },
    };

    if (filter.typesMentoring) {
      where.typesMentoring =
        filter.typesMentoring === MentorshipType.LES_DEUX
          ? MentorshipType.LES_DEUX
          : { in: [filter.typesMentoring, MentorshipType.LES_DEUX] };
    }

    if (filter.pays) {
      where.user = {
        ...where.user,
        pays: { contains: filter.pays, mode: 'insensitive' },
      };
    }

    if (filter.ville) {
      where.user = {
        ...where.user,
        profile: {
          ville: { contains: filter.ville, mode: 'insensitive' },
        },
      };
    }

    if (filter.search) {
      where.OR = [
        { fonction: { contains: filter.search, mode: 'insensitive' } },
        { organisation: { contains: filter.search, mode: 'insensitive' } },
        { biographie: { contains: filter.search, mode: 'insensitive' } },
        {
          user: {
            OR: [
              { nom: { contains: filter.search, mode: 'insensitive' } },
              { prenom: { contains: filter.search, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }

    if (filter.minExperience !== undefined) {
      where.anneesExperience = { gte: filter.minExperience };
    }

    if (filter.disponibilite) {
      where.disponibilites = { contains: filter.disponibilite, mode: 'insensitive' };
    }

    const expertiseNeedle = filter.expertise?.trim().toLowerCase() || '';
    const secteurNeedle = filter.secteur?.trim().toLowerCase() || '';
    const langueRaw = filter.langue?.trim() || '';
    const langueNeedle = langueRaw.toLowerCase();
    const langueNorm = langueRaw ? this.normalizeLanguage(langueRaw) : '';

    const hasArrayFilter = Boolean(expertiseNeedle || secteurNeedle || langueNeedle);

    if (!hasArrayFilter) {
      const [total, mentors] = await Promise.all([
        this.prisma.mentorProfile.count({ where }),
        this.prisma.mentorProfile.findMany({
          where,
          skip,
          take: limit,
          select: this.PUBLIC_MENTOR_SELECT,
          orderBy: {
            anneesExperience: 'desc',
          },
        }),
      ]);

      return {
        data: mentors,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };
    }

    const candidates = await this.prisma.mentorProfile.findMany({
      where,
      select: this.PUBLIC_MENTOR_SELECT,
      orderBy: {
        anneesExperience: 'desc',
      },
    });

    const filtered = candidates.filter((m) => {
      if (expertiseNeedle) {
        const matchExpertise = (m.expertises ?? []).some((e) =>
          e.toLowerCase().includes(expertiseNeedle),
        );
        if (!matchExpertise) {
          return false;
        }
      }

      if (secteurNeedle) {
        const matchSecteur = (m.secteurs ?? []).some((s) =>
          s.toLowerCase().includes(secteurNeedle),
        );
        if (!matchSecteur) {
          return false;
        }
      }

      if (langueNeedle) {
        const matchLangue = (m.langues ?? []).some(
          (l) =>
            this.normalizeLanguage(l) === langueNorm ||
            l.toLowerCase().includes(langueNeedle),
        );
        if (!matchLangue) {
          return false;
        }
      }

      return true;
    });

    const total = filtered.length;
    const mentors = filtered.slice(skip, skip + limit);

    return {
      data: mentors,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Consulter la fiche complète d'un mentor (sans données privées cvUrl / references)
   */
  async getMentorById(mentorIdOrProfileId: string) {
    let mentor = await this.prisma.mentorProfile.findUnique({
      where: { id: mentorIdOrProfileId },
      select: this.PUBLIC_MENTOR_SELECT,
    });

    if (!mentor) {
      mentor = await this.prisma.mentorProfile.findUnique({
        where: { userId: mentorIdOrProfileId },
        select: this.PUBLIC_MENTOR_SELECT,
      });
    }

    if (!mentor) {
      throw new NotFoundException('Fiche mentor introuvable.');
    }

    if (
      mentor.statutValidation !== AccountStatus.ACTIVE ||
      mentor.user.statutCompte !== AccountStatus.ACTIVE ||
      (mentor.user.role !== UserRole.MENTOR &&
        mentor.user.role !== UserRole.EXPERT)
    ) {
      throw new ForbiddenException('Ce profil mentor n’est pas accessible publiquement.');
    }

    return mentor;
  }
}
