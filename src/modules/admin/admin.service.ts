import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { stringify } from 'csv-stringify/sync';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import {
  clearUserTokenRevocation,
  revokeAllUserTokensNow,
} from '../../common/security/token-revocation.js';
import {
  AccountStatus,
  MilieuResidence,
  NotificationType,
  OpportunityCategory,
  OpportunityStatus,
  ProgramStatus,
  ReportStatus,
  RequestStatus,
  SessionStatus,
  Sexe,
  UserRole,
  type Prisma,
} from '../../generated/prisma/client.js';
import {
  NOTIFICATION_CREATE_EVENT,
  type CreateNotificationEvent,
} from '../notifications/notifications.service.js';
import { UsersService } from '../users/users.service.js';
import {
  buildBrandedExcelBuffer,
  buildBrandedPdfBuffer,
  formatFrenchDateTime,
  formatGenderFr,
  formatResidenceFr,
  formatRoleFr,
  formatStatusFr,
} from './acceent-report.builder.js';
import type { ExportQueryDto } from './dto/export-query.dto.js';
import type { ListAdminUsersDto } from './dto/list-admin-users.dto.js';
import type { UpdateUserStatusDto } from './dto/update-user-status.dto.js';
import type { UpdateMatchingWeightsDto } from './dto/update-matching-weights.dto.js';
import type { CreateReportDto } from './dto/create-report.dto.js';
import type { UpdateReportDto } from './dto/update-report.dto.js';
import type { ListReportsDto } from './dto/list-reports.dto.js';

const CV_STORAGE_BUCKET = 'mentor-documents';

function metaString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function formatExportValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return JSON.stringify(value);
}

function sanitizeCsvCell(value: unknown): string {
  const str = formatExportValue(value);
  if (/^[\t\r\n ]*[=+\-@|]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly supabaseService: SupabaseService,
    private readonly eventEmitter: EventEmitter2,
    private readonly usersService: UsersService,
  ) {}

  private emitNotification(payload: CreateNotificationEvent): void {
    this.eventEmitter.emit(NOTIFICATION_CREATE_EVENT, payload);
  }

  // ==========================================
  // F16 & F17 — STATISTIQUES & KPIs D'IMPACT
  // ==========================================

  async getStats() {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const now = new Date();

    // Exécution par vagues bornées (5 requêtes max par vague) pour ne jamais saturer le pooler Supabase
    const [
      users,
      completedProfilesCount,
      activeMentorsCount,
      pendingValidationsCount,
      totalMatchesCount,
    ] = await Promise.all([
      this.prisma.user.findMany({
        select: {
          role: true,
          statutCompte: true,
          sexe: true,
          milieuResidence: true,
          situationHandicap: true,
          pays: true,
          age: true,
          createdAt: true,
        },
      }),
      this.prisma.userProfile.count({
        where: {
          secteurActivite: { not: null },
          niveauEtude: { not: null },
        },
      }),
      this.prisma.mentorProfile.count({
        where: { statutValidation: AccountStatus.ACTIVE, isAvailable: true },
      }),
      this.prisma.user.count({
        where: {
          OR: [
            { statutCompte: AccountStatus.PENDING },
            { mentorProfile: { is: { statutValidation: AccountStatus.PENDING } } },
          ],
        },
      }),
      this.prisma.matchingResult.count(),
    ]);

    const [
      totalRequestsCount,
      pendingRequestsCount,
      activeProgramsCount,
      completedProgramsCount,
      totalSessionsCount,
    ] = await Promise.all([
      this.prisma.mentorshipRequest.count(),
      this.prisma.mentorshipRequest.count({ where: { status: RequestStatus.PENDING } }),
      this.prisma.mentorshipProgram.count({ where: { status: ProgramStatus.ACTIVE } }),
      this.prisma.mentorshipProgram.count({ where: { status: ProgramStatus.COMPLETED } }),
      this.prisma.mentorshipSession.count(),
    ]);

    const [
      completedSessionsCount,
      ratingAggregate,
      masterclassesCount,
      masterclassRegistrationsCount,
      totalOpportunitiesCount,
    ] = await Promise.all([
      this.prisma.mentorshipSession.count({ where: { status: SessionStatus.COMPLETED } }),
      this.prisma.mentorshipSession.aggregate({
        _avg: { rating: true },
        where: { rating: { not: null } },
      }),
      this.prisma.masterclass.count(),
      this.prisma.masterclassRegistration.count(),
      this.prisma.opportunity.count(),
    ]);

    const [
      activeOpportunitiesCount,
      employmentStageOpportunitiesCount,
      trainingOpportunitiesCount,
      distinctOpportunityOrganisations,
      pendingReportsCount,
    ] = await Promise.all([
      this.prisma.opportunity.count({
        where: { status: OpportunityStatus.ACTIVE, dateExpiration: { gte: now } },
      }),
      this.prisma.opportunity.count({
        where: {
          categorie: { in: [OpportunityCategory.EMPLOI, OpportunityCategory.STAGE] },
        },
      }),
      this.prisma.opportunity.count({
        where: { categorie: OpportunityCategory.FORMATION },
      }),
      typeof this.prisma.opportunity?.findMany === 'function'
        ? this.prisma.opportunity.findMany({
            select: { organisation: true },
            distinct: ['organisation'],
          })
        : Promise.resolve([] as Array<{ organisation: string }>),
      this.prisma.report.count({ where: { status: ReportStatus.PENDING } }),
    ]);

    const byRole: Record<string, number> = {};
    const bySexe: Record<string, number> = {};
    const byMilieuResidence: Record<string, number> = {};
    const byCountry: Record<string, number> = {};
    const byAgeGroup: Record<string, number> = {
      '15-24': 0,
      '25-34': 0,
      '35-44': 0,
      '45+': 0,
      nonRenseigne: 0,
    };

    let activeUsers = 0;
    let newUsersLast30Days = 0;
    let sdhCount = 0;

    for (const u of users) {
      byRole[u.role] = (byRole[u.role] || 0) + 1;
      if (u.statutCompte === AccountStatus.ACTIVE) {
        activeUsers++;
      }
      if (u.createdAt >= thirtyDaysAgo) {
        newUsersLast30Days++;
      }
      if (u.sexe) {
        bySexe[u.sexe] = (bySexe[u.sexe] || 0) + 1;
      }
      if (u.milieuResidence) {
        byMilieuResidence[u.milieuResidence] =
          (byMilieuResidence[u.milieuResidence] || 0) + 1;
      }
      if (u.situationHandicap) {
        sdhCount++;
      }
      if (u.pays) {
        byCountry[u.pays] = (byCountry[u.pays] || 0) + 1;
      }
      if (u.age === null) {
        byAgeGroup.nonRenseigne++;
      } else if (u.age <= 24) {
        byAgeGroup['15-24']++;
      } else if (u.age <= 34) {
        byAgeGroup['25-34']++;
      } else if (u.age <= 44) {
        byAgeGroup['35-44']++;
      } else {
        byAgeGroup['45+']++;
      }
    }

    const totalFinishedOrActivePrograms = activeProgramsCount + completedProgramsCount;
    const programCompletionRate =
      totalFinishedOrActivePrograms > 0
        ? Math.round((completedProgramsCount / totalFinishedOrActivePrograms) * 1000) / 10
        : 0;

    const usersWithGender = users.filter((u) => u.sexe !== null);
    const femalesCount = bySexe[Sexe.FEMME] || 0;
    const malesCount = bySexe[Sexe.HOMME] || 0;
    const femalePercentage =
      usersWithGender.length > 0
        ? Math.round((femalesCount / usersWithGender.length) * 100)
        : 0;
    const malePercentage =
      usersWithGender.length > 0
        ? Math.round((malesCount / usersWithGender.length) * 100)
        : 0;

    const usersWithResidence = users.filter((u) => u.milieuResidence !== null);
    const ruralCount = byMilieuResidence[MilieuResidence.RURAL] || 0;
    const urbanCount = byMilieuResidence[MilieuResidence.URBAIN] || 0;
    const ruralPercentage =
      usersWithResidence.length > 0
        ? Math.round((ruralCount / usersWithResidence.length) * 100)
        : 0;
    const urbanPercentage =
      usersWithResidence.length > 0
        ? Math.round((urbanCount / usersWithResidence.length) * 100)
        : 0;

    const sdhPercentage =
      users.length > 0 ? Math.round((sdhCount / users.length) * 100) : 0;

    const usersWithAge = users.filter((u) => typeof u.age === 'number' && u.age > 0);
    const averageAge =
      usersWithAge.length > 0
        ? Math.round(
            usersWithAge.reduce((acc, u) => acc + (u.age ?? 0), 0) /
              usersWithAge.length,
          )
        : 0;

    const satisfactionRate = ratingAggregate._avg.rating
      ? Math.round((ratingAggregate._avg.rating / 5) * 100)
      : 0;

    const activePartnersCount = users.filter(
      (u) => u.role === UserRole.PARTENAIRE && u.statutCompte === AccountStatus.ACTIVE,
    ).length;
    const distinctOrganisationsCount = new Set(
      (distinctOpportunityOrganisations ?? [])
        .map((item) => item.organisation?.trim().toLowerCase())
        .filter(Boolean),
    ).size;
    const enterprisesCount = Math.max(activePartnersCount, distinctOrganisationsCount);

    return {
      kpis: {
        totalUsers: users.length,
        activeUsers,
        newUsersLast30Days,
        completedProfilesCount,
        activeMentorsCount,
        pendingValidationsCount,
        totalMatchesCount,
        totalRequestsCount,
        pendingRequestsCount,
        activeProgramsCount,
        completedProgramsCount,
        programCompletionRate,
        totalSessionsCount,
        completedSessionsCount,
        averageSatisfactionRating: ratingAggregate._avg.rating
          ? Math.round(ratingAggregate._avg.rating * 100) / 100
          : null,
        satisfactionRate,
        masterclassesCount,
        masterclassRegistrationsCount,
        trainingOpportunitiesCount,
        totalOpportunitiesCount,
        activeOpportunitiesCount,
        employmentStageOpportunitiesCount,
        activePartnersCount,
        enterprisesCount,
        pendingReportsCount,
      },
      demographics: {
        byRole,
        bySexe,
        byMilieuResidence,
        sdhCount,
        byCountry,
        byAgeGroup,
        femalePercentage,
        malePercentage,
        ruralPercentage,
        urbanPercentage,
        sdhPercentage,
        averageAge,
      },
    };
  }

  // ==========================================
  // F16 — VALIDATION MENTORS & GESTION COMPTES
  // ==========================================

  async getPendingValidations() {
    const candidates = await this.prisma.user.findMany({
      where: {
        OR: [
          { statutCompte: AccountStatus.PENDING },
          { mentorProfile: { is: { statutValidation: AccountStatus.PENDING } } },
        ],
      },
      include: {
        mentorProfile: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return Promise.all(
      candidates.map(async (u) => {
        let signedCvUrl: string | null = null;
        const rawCv = u.mentorProfile?.cvUrl;
        if (rawCv) {
          if (rawCv.startsWith('https://') || rawCv.startsWith('http://')) {
            signedCvUrl = rawCv;
          } else {
            signedCvUrl = await this.supabaseService.createSignedUrl(
              CV_STORAGE_BUCKET,
              rawCv,
              3600,
            );
          }
        }

        return {
          id: u.id,
          email: u.email,
          nom: u.nom,
          prenom: u.prenom,
          role: u.role,
          statutCompte: u.statutCompte,
          pays: u.pays,
          createdAt: u.createdAt,
          mentorProfile: u.mentorProfile
            ? {
                ...u.mentorProfile,
                signedCvUrl,
              }
            : null,
        };
      }),
    );
  }

  async listUsers(filter: ListAdminUsersDto) {
    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {};
    if (filter.role) {
      where.role = filter.role;
    }
    if (filter.status) {
      where.statutCompte = filter.status;
    }
    if (filter.search) {
      where.OR = [
        { nom: { contains: filter.search, mode: 'insensitive' } },
        { prenom: { contains: filter.search, mode: 'insensitive' } },
        { email: { contains: filter.search, mode: 'insensitive' } },
        { pays: { contains: filter.search, mode: 'insensitive' } },
      ];
    }

    const [total, data] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: {
          profile: { select: { ville: true, secteurActivite: true, photoUrl: true } },
          mentorProfile: {
            select: {
              id: true,
              fonction: true,
              organisation: true,
              statutValidation: true,
              isAvailable: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async updateUserStatus(adminId: string, userId: string, dto: UpdateUserStatusDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { mentorProfile: true },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const isActive = dto.status === AccountStatus.ACTIVE;
    if (adminId === userId && !isActive) {
      throw new BadRequestException(
        'Vous ne pouvez pas suspendre ou désactiver votre propre compte administrateur.',
      );
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        statutCompte: dto.status,
        ...(user.mentorProfile
          ? {
              mentorProfile: {
                update: {
                  statutValidation: dto.status,
                  isAvailable: isActive,
                  verifiedAt: isActive ? new Date() : null,
                  verifiedBy: isActive ? adminId : null,
                },
              },
            }
          : {}),
      },
      include: { mentorProfile: true },
    });

    if (
      (dto.status === AccountStatus.SUSPENDED ||
        dto.status === AccountStatus.REJECTED) &&
      this.prisma.availabilitySlot?.updateMany
    ) {
      await this.prisma.availabilitySlot.updateMany({
        where: { mentorId: userId, isActive: true },
        data: { isActive: false },
      });
    }

    if (user.supabaseUid) {
      if (
        dto.status === AccountStatus.SUSPENDED ||
        dto.status === AccountStatus.REJECTED
      ) {
        revokeAllUserTokensNow(user.supabaseUid);
      } else if (dto.status === AccountStatus.ACTIVE) {
        clearUserTokenRevocation(user.supabaseUid);
      }

      try {
        const adminClient = this.supabaseService.getAdminClient();
        const isBlocked =
          dto.status === AccountStatus.SUSPENDED ||
          dto.status === AccountStatus.REJECTED;
        await adminClient.auth.admin.updateUserById(user.supabaseUid, {
          app_metadata: {
            status: dto.status,
            statutCompte: dto.status,
          },
          ban_duration: isBlocked ? '876000h' : 'none',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Échec non bloquant de synchronisation app_metadata Supabase (${user.supabaseUid}): ${msg}`,
        );
      }
    }

    this.emitNotification({
      userId: user.id,
      type: NotificationType.SYSTEM,
      titre: 'Mise à jour de votre statut de compte',
      message: dto.reason
        ? `Statut du compte mis à jour (${dto.status}) : ${dto.reason}`
        : `Le statut de votre compte est désormais : ${dto.status}.`,
      data: { status: dto.status },
    });

    return updated;
  }

  async updateUserRole(adminId: string, userId: string, role: UserRole) {
    if (adminId === userId && role !== UserRole.ADMIN) {
      throw new BadRequestException(
        'Vous ne pouvez pas retirer les droits administrateur de votre propre compte.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { mentorProfile: { select: { id: true } } },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const keepsMentorCapability =
      role === UserRole.MENTOR || role === UserRole.EXPERT;

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        role,
        ...(!keepsMentorCapability && user.mentorProfile
          ? {
              mentorProfile: {
                update: {
                  isAvailable: false,
                },
              },
            }
          : {}),
      },
    });

    if (user.supabaseUid) {
      try {
        const adminClient = this.supabaseService.getAdminClient();
        await adminClient.auth.admin.updateUserById(user.supabaseUid, {
          app_metadata: { role },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Échec non bloquant de synchronisation rôle Supabase (${user.supabaseUid}): ${msg}`,
        );
      }
    }

    return updated;
  }

  async deleteUser(adminId: string, userId: string) {
    if (adminId === userId) {
      throw new BadRequestException(
        'Vous ne pouvez pas supprimer votre propre compte administrateur depuis cet écran.',
      );
    }

    return this.usersService.deleteAccount(userId);
  }

  async syncAuthUsers() {
    const adminClient = this.supabaseService.getAdminClient();
    const existingUsers = await this.prisma.user.findMany({
      select: { supabaseUid: true, email: true },
    });

    const existingUids = new Set(existingUsers.map((u) => u.supabaseUid));
    const existingEmails = new Set(existingUsers.map((u) => u.email.toLowerCase()));

    let page = 1;
    const perPage = 200;
    let syncedCount = 0;

    while (true) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users?.length) {
        break;
      }

      for (const authUser of data.users) {
        if (!authUser.email) {
          continue;
        }
        const normalizedEmail = authUser.email.toLowerCase();
        if (existingUids.has(authUser.id) || existingEmails.has(normalizedEmail)) {
          continue;
        }

        const appMeta = (authUser.app_metadata || {}) as Record<string, unknown>;
        const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
        const trustedAppRole = metaString(appMeta.role).toUpperCase();
        const requestedSelfRole = metaString(
          meta.account_type,
          metaString(meta.role, 'BENEFICIAIRE'),
        ).toUpperCase();

        // SÉCURITÉ CRITIQUE : user_metadata est modifiable par le client ; seul app_metadata
        // (géré par service_role) peut octroyer le rôle ADMIN.
        let role: UserRole = UserRole.BENEFICIAIRE;
        if (
          trustedAppRole === 'ADMIN' ||
          trustedAppRole === 'MENTOR' ||
          trustedAppRole === 'EXPERT' ||
          trustedAppRole === 'PARTENAIRE' ||
          trustedAppRole === 'BENEFICIAIRE'
        ) {
          role = trustedAppRole as UserRole;
        } else if (
          requestedSelfRole === 'MENTOR' ||
          requestedSelfRole === 'EXPERT' ||
          requestedSelfRole === 'PARTENAIRE'
        ) {
          role = requestedSelfRole as UserRole;
        }

        const rawSexe = metaString(meta.sexe).toUpperCase();
        const sexe =
          rawSexe === 'HOMME' ? Sexe.HOMME : rawSexe === 'FEMME' ? Sexe.FEMME : null;

        const rawMilieu = metaString(meta.milieu_residence).toUpperCase();
        const milieuResidence =
          rawMilieu === 'RURAL'
            ? MilieuResidence.RURAL
            : rawMilieu === 'URBAIN'
            ? MilieuResidence.URBAIN
            : null;

        await this.prisma.user.create({
          data: {
            supabaseUid: authUser.id,
            email: authUser.email,
            nom: metaString(meta.last_name, metaString(meta.nom)),
            prenom: metaString(meta.first_name, metaString(meta.prenom)),
            telephone: typeof meta.phone === 'string' ? meta.phone : null,
            pays: metaString(meta.country),
            role,
            statutCompte:
              role === UserRole.BENEFICIAIRE ||
              (role === UserRole.ADMIN && trustedAppRole === 'ADMIN')
                ? AccountStatus.ACTIVE
                : AccountStatus.PENDING,
            sexe,
            milieuResidence,
            situationHandicap: meta.sdh === 'Oui' || meta.sdh === true,
          },
        });

        existingUids.add(authUser.id);
        existingEmails.add(normalizedEmail);
        syncedCount++;
      }

      if (data.users.length < perPage) {
        break;
      }
      page++;
    }

    return {
      message: `${syncedCount} compte(s) synchronisé(s) depuis Supabase Auth.`,
      syncedCount,
    };
  }

  async listPrograms(page = 1, limit = 20) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));
    const skip = (safePage - 1) * safeLimit;
    const [total, data] = await Promise.all([
      this.prisma.mentorshipProgram.count(),
      this.prisma.mentorshipProgram.findMany({
        include: {
          mentor: { select: { id: true, nom: true, prenom: true, email: true } },
          mentee: { select: { id: true, nom: true, prenom: true, email: true } },
          _count: { select: { goals: true, tasks: true, sessions: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
      }),
    ]);

    return {
      data,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listSessions(page = 1, limit = 20) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 20)));
    const skip = (safePage - 1) * safeLimit;
    const [total, data] = await Promise.all([
      this.prisma.mentorshipSession.count(),
      this.prisma.mentorshipSession.findMany({
        include: {
          mentor: { select: { id: true, nom: true, prenom: true, email: true } },
          mentee: { select: { id: true, nom: true, prenom: true, email: true } },
        },
        orderBy: { dateDebut: 'desc' },
        skip,
        take: safeLimit,
      }),
    ]);

    return {
      data,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getRecentActivities() {
    const [recentUsers, recentRequests, recentReports] = await Promise.all([
      this.prisma.user.findMany({
        select: {
          id: true,
          nom: true,
          prenom: true,
          email: true,
          role: true,
          statutCompte: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.mentorshipRequest.findMany({
        select: {
          id: true,
          objectif: true,
          status: true,
          createdAt: true,
          mentee: { select: { nom: true, prenom: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.report.findMany({
        select: { id: true, targetType: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return { recentUsers, recentRequests, recentReports };
  }

  // ==========================================
  // F05 / F16 — PONDÉRATIONS MATCHING
  // ==========================================

  async getMatchingWeights() {
    const config = await this.prisma.matchingWeightConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    if (!config) {
      return {
        expertiseWeight: 0.3,
        objectiveWeight: 0.25,
        sectorWeight: 0.15,
        availabilityWeight: 0.1,
        languageWeight: 0.1,
        formatWeight: 0.1,
        isDefault: true,
      };
    }

    return config;
  }

  async updateMatchingWeights(adminId: string, dto: UpdateMatchingWeightsDto) {
    const total =
      dto.expertiseWeight +
      dto.objectiveWeight +
      dto.sectorWeight +
      dto.availabilityWeight +
      dto.languageWeight +
      dto.formatWeight;

    if (total < 0.99 || total > 1.01) {
      throw new BadRequestException(
        `La somme des pondérations doit être égale à 1.0 (actuellement ${total.toFixed(3)}).`,
      );
    }

    const existing = await this.prisma.matchingWeightConfig.findFirst({
      orderBy: { updatedAt: 'desc' },
    });

    const payload = {
      expertiseWeight: dto.expertiseWeight,
      objectiveWeight: dto.objectiveWeight,
      sectorWeight: dto.sectorWeight,
      availabilityWeight: dto.availabilityWeight,
      languageWeight: dto.languageWeight,
      formatWeight: dto.formatWeight,
      updatedBy: adminId,
    };

    const savedConfig = existing
      ? await this.prisma.matchingWeightConfig.update({
          where: { id: existing.id },
          data: payload,
        })
      : await this.prisma.matchingWeightConfig.create({
          data: payload,
        });

    if (typeof this.prisma.matchingResult?.deleteMany === 'function') {
      await this.prisma.matchingResult.deleteMany({});
    }

    return savedConfig;
  }

  // ==========================================
  // F16 — SIGNALEMENTS (REPORTS)
  // ==========================================

  async createReport(reporterId: string, dto: CreateReportDto) {
    if (dto.reportedUserId) {
      const targetUser = await this.prisma.user.findUnique({
        where: { id: dto.reportedUserId },
        select: { id: true },
      });
      if (!targetUser) {
        throw new NotFoundException('Utilisateur signalé introuvable.');
      }
    }

    return this.prisma.report.create({
      data: {
        reporterId,
        reportedUserId: dto.reportedUserId ?? null,
        targetType: dto.targetType,
        targetId: dto.targetId,
        motif: dto.motif,
      },
    });
  }

  async getMyReports(reporterId: string) {
    return this.prisma.report.findMany({
      where: { reporterId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listReports(filter: ListReportsDto) {
    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ReportWhereInput = {};
    if (filter.status) {
      where.status = filter.status;
    }

    const [total, data] = await Promise.all([
      this.prisma.report.count({ where }),
      this.prisma.report.findMany({
        where,
        include: {
          reporter: { select: { id: true, nom: true, prenom: true, email: true } },
          reportedUser: { select: { id: true, nom: true, prenom: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async updateReport(reportId: string, dto: UpdateReportDto) {
    const existing = await this.prisma.report.findUnique({
      where: { id: reportId },
    });

    if (!existing) {
      throw new NotFoundException('Signalement introuvable.');
    }

    const isFinalStatus =
      dto.status === ReportStatus.RESOLVED || dto.status === ReportStatus.DISMISSED;

    return this.prisma.report.update({
      where: { id: reportId },
      data: {
        status: dto.status,
        ...(dto.adminNotes !== undefined ? { adminNotes: dto.adminNotes } : {}),
        resolvedAt: isFinalStatus ? new Date() : null,
      },
    });
  }

  // ==========================================
  // F17 — EXPORTS BRANDÉS ACCEENT (EXCEL, PDF, CSV)
  // ==========================================

  async exportUsers(
    format: 'csv' | 'xlsx' | 'pdf',
    filter?: ExportQueryDto,
  ) {
    const where: Prisma.UserWhereInput = {};
    if (filter?.role) {
      where.role = filter.role;
    }
    if (filter?.status) {
      where.statutCompte = filter.status;
    }
    if (filter?.inclusion === 'FEMMES') {
      where.sexe = Sexe.FEMME;
    } else if (filter?.inclusion === 'RURAL') {
      where.milieuResidence = MilieuResidence.RURAL;
    } else if (filter?.inclusion === 'SDH') {
      where.situationHandicap = true;
    }
    if (filter?.search?.trim()) {
      const q = filter.search.trim();
      where.OR = [
        { nom: { contains: q, mode: 'insensitive' } },
        { prenom: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { pays: { contains: q, mode: 'insensitive' } },
      ];
    }

    const hasFilters = Object.keys(where).length > 0;
    const users = await this.prisma.user.findMany({
      ...(hasFilters ? { where } : {}),
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        telephone: true,
        nom: true,
        prenom: true,
        role: true,
        statutCompte: true,
        pays: true,
        age: true,
        sexe: true,
        milieuResidence: true,
        situationHandicap: true,
        createdAt: true,
      },
    });

    const activeCount = users.filter(
      (u) => u.statutCompte === AccountStatus.ACTIVE,
    ).length;
    const beneficiariesCount = users.filter(
      (u) => u.role === UserRole.BENEFICIAIRE,
    ).length;
    const mentorsExpertsCount = users.filter(
      (u) => u.role === UserRole.MENTOR || u.role === UserRole.EXPERT,
    ).length;
    const femalesCount = users.filter((u) => u.sexe === Sexe.FEMME).length;
    const sdhCount = users.filter((u) => u.situationHandicap).length;

    const activeFilterLabels: string[] = [];
    if (filter?.role) activeFilterLabels.push(`Rôle : ${formatRoleFr(filter.role)}`);
    if (filter?.status) activeFilterLabels.push(`Statut : ${formatStatusFr(filter.status)}`);
    if (filter?.inclusion) activeFilterLabels.push(`Inclusion : ${filter.inclusion}`);
    if (filter?.search?.trim()) activeFilterLabels.push(`Recherche : "${filter.search.trim()}"`);

    const subtitle =
      activeFilterLabels.length > 0
        ? `Filtres appliqués — ${activeFilterLabels.join(' · ')}`
        : 'Répertoire complet des comptes inscrits sur la plateforme';

    const styledRows = users.map((u, idx) => ({
      rang: idx + 1,
      prenom: formatExportValue(u.prenom),
      nom: formatExportValue(u.nom),
      email: formatExportValue(u.email),
      telephone: formatExportValue(u.telephone || '—'),
      role: formatRoleFr(u.role),
      statutCompte: formatStatusFr(u.statutCompte),
      pays: formatExportValue(u.pays || '—'),
      age: u.age ?? '—',
      sexe: formatGenderFr(u.sexe),
      milieuResidence: formatResidenceFr(u.milieuResidence),
      situationHandicap: u.situationHandicap ? 'Oui' : 'Non',
      createdAt: formatFrenchDateTime(u.createdAt),
    }));

    if (format === 'xlsx') {
      const buffer = await buildBrandedExcelBuffer([
        {
          sheetName: 'Utilisateurs ACCEENT',
          title: 'ACCEENT MENTORING — RÉPERTOIRE DES UTILISATEURS',
          subtitle,
          summaryText: `Total exporté : ${users.length}  |  Actifs : ${activeCount}  |  Bénéficiaires : ${beneficiariesCount}  |  Mentors & Experts : ${mentorsExpertsCount}  |  Femmes : ${femalesCount}  |  Inclusion SDH : ${sdhCount}`,
          columns: [
            { header: 'N°', key: 'rang', width: 7, align: 'center' },
            { header: 'Prénom', key: 'prenom', width: 18 },
            { header: 'Nom', key: 'nom', width: 18 },
            { header: 'Email', key: 'email', width: 28 },
            { header: 'Téléphone', key: 'telephone', width: 16 },
            { header: 'Rôle', key: 'role', width: 16, isHighlight: true },
            {
              header: 'Statut',
              key: 'statutCompte',
              width: 14,
              align: 'center',
              isStatus: true,
            },
            { header: 'Pays', key: 'pays', width: 15 },
            { header: 'Âge', key: 'age', width: 8, align: 'center' },
            { header: 'Genre', key: 'sexe', width: 14, align: 'center' },
            {
              header: 'Milieu',
              key: 'milieuResidence',
              width: 14,
              align: 'center',
            },
            {
              header: 'Inclusion SDH',
              key: 'situationHandicap',
              width: 14,
              align: 'center',
            },
            {
              header: 'Date inscription',
              key: 'createdAt',
              width: 19,
              align: 'center',
            },
          ],
          rows: styledRows,
          footerLabel: `Total : ${users.length} compte(s) utilisateur(s) — Plateforme ACCEENT Mentoring`,
        },
      ]);

      return {
        buffer,
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: 'acceent-utilisateurs.xlsx',
      };
    }

    if (format === 'pdf') {
      const buffer = await buildBrandedPdfBuffer({
        orientation: 'landscape',
        title: 'ACCEENT MENTORING — RÉPERTOIRE DES UTILISATEURS',
        subtitle,
        kpiPills: [
          { label: 'Total exporté', value: `${users.length} compte(s)` },
          { label: 'Comptes actifs', value: `${activeCount}` },
          { label: 'Mentors & Experts', value: `${mentorsExpertsCount}` },
          {
            label: 'Femmes / SDH',
            value: `${femalesCount} Femme(s) - ${sdhCount} SDH`,
          },
        ],
        sections: [
          {
            sectionTitle: 'Liste nominative des utilisateurs',
            columns: [
              { header: 'N°', key: 'rang', widthRatio: 0.5, align: 'center' },
              { header: 'Prénom & Nom', key: 'fullName', widthRatio: 1.8 },
              { header: 'Email', key: 'email', widthRatio: 2.2 },
              { header: 'Téléphone', key: 'telephone', widthRatio: 1.2 },
              {
                header: 'Rôle',
                key: 'role',
                widthRatio: 1.15,
                isHighlight: true,
              },
              {
                header: 'Statut',
                key: 'statutCompte',
                widthRatio: 1.0,
                align: 'center',
                isStatus: true,
              },
              { header: 'Pays', key: 'pays', widthRatio: 1.0 },
              {
                header: 'Genre / Âge',
                key: 'demog',
                widthRatio: 1.1,
                align: 'center',
              },
              {
                header: 'Milieu / SDH',
                key: 'inclusion',
                widthRatio: 1.1,
                align: 'center',
              },
              {
                header: 'Inscription',
                key: 'createdAt',
                widthRatio: 1.25,
                align: 'center',
              },
            ],
            rows: styledRows.map((r) => ({
              ...r,
              fullName: `${r.prenom} ${r.nom}`.trim(),
              demog: `${r.sexe === 'Non renseigné' ? '—' : r.sexe} / ${r.age}`,
              inclusion: `${r.milieuResidence === 'Non renseigné' ? '—' : r.milieuResidence} (SDH:${r.situationHandicap})`,
            })),
          },
        ],
      });

      return {
        buffer,
        contentType: 'application/pdf',
        filename: 'acceent-utilisateurs.pdf',
      };
    }

    const csvRows = users.map((u) => ({
      ID: sanitizeCsvCell(u.id),
      Prenom: sanitizeCsvCell(u.prenom),
      Nom: sanitizeCsvCell(u.nom),
      Email: sanitizeCsvCell(u.email),
      Telephone: sanitizeCsvCell(u.telephone || ''),
      Role: sanitizeCsvCell(formatRoleFr(u.role)),
      Statut: sanitizeCsvCell(formatStatusFr(u.statutCompte)),
      Pays: sanitizeCsvCell(u.pays),
      Age: sanitizeCsvCell(u.age),
      Genre: sanitizeCsvCell(formatGenderFr(u.sexe)),
      Milieu: sanitizeCsvCell(formatResidenceFr(u.milieuResidence)),
      Inclusion_SDH: sanitizeCsvCell(u.situationHandicap ? 'Oui' : 'Non'),
      Date_Inscription: sanitizeCsvCell(formatFrenchDateTime(u.createdAt)),
    }));

    const csvText = stringify(csvRows, { header: true });
    return {
      buffer: Buffer.from(`\uFEFF${csvText}`, 'utf-8'),
      contentType: 'text/csv; charset=utf-8',
      filename: 'acceent-utilisateurs.csv',
    };
  }

  async exportImpactReport(format: 'csv' | 'xlsx' | 'pdf') {
    const stats = await this.getStats();
    const k = stats.kpis;
    const d = stats.demographics;

    const structuredKpiRows: Array<{
      categorie: string;
      indicateur: string;
      valeur: string | number;
      detail: string;
    }> = [
      {
        categorie: 'Communauté',
        indicateur: 'Utilisateurs inscrits',
        valeur: k.totalUsers,
        detail: `${k.activeUsers} compte(s) actif(s) · +${k.newUsersLast30Days} sur 30 jours`,
      },
      {
        categorie: 'Communauté',
        indicateur: 'Profils complétés',
        valeur: k.completedProfilesCount,
        detail: 'Profils ayant renseigné secteur et niveau d’étude',
      },
      {
        categorie: 'Communauté',
        indicateur: 'Mentors actifs et disponibles',
        valeur: k.activeMentorsCount,
        detail: `${k.pendingValidationsCount} candidature(s) en attente de validation`,
      },
      {
        categorie: 'Matching & Parcours',
        indicateur: 'Recommandations de matching générées',
        valeur: k.totalMatchesCount,
        detail: `${k.totalRequestsCount} demande(s) envoyée(s) (${k.pendingRequestsCount} en attente)`,
      },
      {
        categorie: 'Matching & Parcours',
        indicateur: 'Parcours de mentoring actifs',
        valeur: k.activeProgramsCount,
        detail: `${k.completedProgramsCount} parcours terminé(s) · Taux de complétion : ${k.programCompletionRate}%`,
      },
      {
        categorie: 'Sessions & Qualité',
        indicateur: 'Séances de mentoring réalisées',
        valeur: k.completedSessionsCount,
        detail: `Sur ${k.totalSessionsCount} séance(s) planifiée(s) au total`,
      },
      {
        categorie: 'Sessions & Qualité',
        indicateur: 'Taux de satisfaction global',
        valeur: `${k.satisfactionRate}%`,
        detail:
          k.averageSatisfactionRating !== null
            ? `Note moyenne : ${k.averageSatisfactionRating} / 5`
            : 'Aucune évaluation enregistrée',
      },
      {
        categorie: 'Formations & Opportunités',
        indicateur: 'Masterclasses & Formations',
        valeur: k.masterclassesCount + k.trainingOpportunitiesCount,
        detail: `${k.masterclassesCount} masterclass(es) (${k.masterclassRegistrationsCount} inscrit(s)) · ${k.trainingOpportunitiesCount} formation(s)`,
      },
      {
        categorie: 'Formations & Opportunités',
        indicateur: 'Opportunités publiées',
        valeur: k.totalOpportunitiesCount,
        detail: `${k.activeOpportunitiesCount} offre(s) ouverte(s) · ${k.employmentStageOpportunitiesCount} emploi/stage`,
      },
      {
        categorie: 'Partenariats & Gouvernance',
        indicateur: 'Entreprises & Partenaires mobilisés',
        valeur: k.enterprisesCount,
        detail: `${k.activePartnersCount} compte(s) partenaire(s) actif(s) · ${k.pendingReportsCount} signalement(s) ouvert(s)`,
      },
    ];

    const demographicRows: Array<{
      dimension: string;
      segment: string;
      effectif: string | number;
      indicateur: string;
    }> = [
      ...Object.entries(d.byRole).map(([roleKey, count]) => ({
        dimension: 'Répartition par rôle',
        segment: formatRoleFr(roleKey),
        effectif: count,
        indicateur:
          k.totalUsers > 0
            ? `${Math.round((count / k.totalUsers) * 100)}% des inscrits`
            : '0%',
      })),
      {
        dimension: 'Genre & Inclusion',
        segment: 'Femmes',
        effectif: d.bySexe.FEMME ?? 0,
        indicateur: `${d.femalePercentage}% des profils renseignés`,
      },
      {
        dimension: 'Genre & Inclusion',
        segment: 'Hommes',
        effectif: d.bySexe.HOMME ?? 0,
        indicateur: `${d.malePercentage}% des profils renseignés`,
      },
      {
        dimension: 'Milieu de résidence',
        segment: 'Milieu rural',
        effectif: d.byMilieuResidence.RURAL ?? 0,
        indicateur: `${d.ruralPercentage}% des profils renseignés`,
      },
      {
        dimension: 'Milieu de résidence',
        segment: 'Milieu urbain',
        effectif: d.byMilieuResidence.URBAIN ?? 0,
        indicateur: `${d.urbanPercentage}% des profils renseignés`,
      },
      {
        dimension: 'Accessibilité (SDH)',
        segment: 'Personnes en situation de handicap',
        effectif: d.sdhCount,
        indicateur: `${d.sdhPercentage}% du total des inscrits`,
      },
      {
        dimension: 'Démographie d’âge',
        segment: `Âge moyen (${d.averageAge > 0 ? `${d.averageAge} ans` : 'Non renseigné'})`,
        effectif: `15-24: ${d.byAgeGroup['15-24']} | 25-34: ${d.byAgeGroup['25-34']} | 35+: ${d.byAgeGroup['35-44'] + d.byAgeGroup['45+']}`,
        indicateur: `${d.byAgeGroup.nonRenseigne} non renseigné(s)`,
      },
    ];

    if (format === 'xlsx') {
      const buffer = await buildBrandedExcelBuffer([
        {
          sheetName: 'Indicateurs KPIs',
          title: 'ACCEENT MENTORING — RAPPORT D’IMPACT & INDICATEURS CLÉS',
          subtitle:
            'Bilan consolidé d’activité, de mentoring, d’employabilité et de satisfaction (F17)',
          summaryText: `Utilisateurs : ${k.totalUsers}  |  Mentors actifs : ${k.activeMentorsCount}  |  Parcours actifs : ${k.activeProgramsCount}  |  Séances clôturées : ${k.completedSessionsCount}  |  Satisfaction : ${k.satisfactionRate}%`,
          columns: [
            {
              header: 'Axe stratégique',
              key: 'categorie',
              width: 26,
              isHighlight: true,
            },
            { header: 'Indicateur de performance', key: 'indicateur', width: 34 },
            { header: 'Valeur', key: 'valeur', width: 16, align: 'center' },
            { header: 'Détail & lecture métier', key: 'detail', width: 52 },
          ],
          rows: structuredKpiRows,
          footerLabel:
            'Synthèse officielle des indicateurs F17 — Plateforme ACCEENT Mentoring',
        },
        {
          sheetName: 'Inclusion & Démographie',
          title: 'ACCEENT MENTORING — INCLUSION & RÉPARTITION DÉMOGRAPHIQUE',
          subtitle:
            'Analyse par rôle, genre, milieu de résidence, tranche d’âge et situation de handicap',
          summaryText: `Femmes : ${d.femalePercentage}%  |  Milieu rural : ${d.ruralPercentage}%  |  Inclusion SDH : ${d.sdhCount} (${d.sdhPercentage}%)  |  Âge moyen : ${d.averageAge || '—'} ans`,
          columns: [
            {
              header: 'Dimension',
              key: 'dimension',
              width: 26,
              isHighlight: true,
            },
            { header: 'Segment', key: 'segment', width: 34 },
            {
              header: 'Effectif / Répartition',
              key: 'effectif',
              width: 28,
              align: 'center',
            },
            { header: 'Part relative', key: 'indicateur', width: 34 },
          ],
          rows: demographicRows,
          footerLabel:
            'Suivi d’impact socio-économique et d’inclusion — ACCEENT Mentoring',
        },
      ]);

      return {
        buffer,
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: 'acceent-rapport-impact.xlsx',
      };
    }

    if (format === 'pdf') {
      const buffer = await buildBrandedPdfBuffer({
        orientation: 'portrait',
        title: 'ACCEENT MENTORING — RAPPORT D’IMPACT & KPIs',
        subtitle:
          'Indicateurs clés d’accompagnement, d’insertion professionnelle et d’inclusion (F17)',
        kpiPills: [
          { label: 'Inscrits / Actifs', value: `${k.totalUsers} (${k.activeUsers} actifs)` },
          { label: 'Mentors actifs', value: `${k.activeMentorsCount}` },
          { label: 'Séances terminées', value: `${k.completedSessionsCount}` },
          {
            label: 'Satisfaction',
            value: k.satisfactionRate > 0 ? `${k.satisfactionRate}%` : '—',
          },
        ],
        sections: [
          {
            sectionTitle: 'Indicateurs clés de performance (F17)',
            columns: [
              {
                header: 'Axe',
                key: 'categorie',
                widthRatio: 1.25,
                isHighlight: true,
              },
              { header: 'Indicateur', key: 'indicateur', widthRatio: 1.65 },
              {
                header: 'Valeur',
                key: 'valeur',
                widthRatio: 0.75,
                align: 'center',
              },
              { header: 'Détail', key: 'detail', widthRatio: 2.35 },
            ],
            rows: structuredKpiRows,
          },
          {
            sectionTitle: 'Répartition démographique & inclusion',
            columns: [
              {
                header: 'Dimension',
                key: 'dimension',
                widthRatio: 1.35,
                isHighlight: true,
              },
              { header: 'Segment', key: 'segment', widthRatio: 1.85 },
              {
                header: 'Effectif',
                key: 'effectif',
                widthRatio: 1.25,
                align: 'center',
              },
              { header: 'Part / Repère', key: 'indicateur', widthRatio: 1.55 },
            ],
            rows: demographicRows,
          },
        ],
      });

      return {
        buffer,
        contentType: 'application/pdf',
        filename: 'acceent-rapport-impact.pdf',
      };
    }

    const csvRows = structuredKpiRows.map((row) => ({
      Categorie: sanitizeCsvCell(row.categorie),
      Indicateur: sanitizeCsvCell(row.indicateur),
      Valeur: sanitizeCsvCell(row.valeur),
      Detail: sanitizeCsvCell(row.detail),
    }));

    const csvText = stringify(csvRows, { header: true });
    return {
      buffer: Buffer.from(`\uFEFF${csvText}`, 'utf-8'),
      contentType: 'text/csv; charset=utf-8',
      filename: 'acceent-rapport-impact.csv',
    };
  }
}
