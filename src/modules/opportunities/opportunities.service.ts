import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  PrismaService,
  isTransientDatabaseError,
} from '../../core/database/prisma.service.js';
import { MailService } from '../../core/mail/mail.service.js';
import {
  AccountStatus,
  NotificationType,
  OpportunityStatus,
  UserRole,
  type Prisma,
} from '../../generated/prisma/client.js';
import type { CreateOpportunityDto } from './dto/create-opportunity.dto.js';
import type { UpdateOpportunityDto } from './dto/update-opportunity.dto.js';
import type { FilterOpportunitiesDto } from './dto/filter-opportunities.dto.js';

@Injectable()
export class OpportunitiesService {
  private readonly logger = new Logger(OpportunitiesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly mailService?: MailService,
  ) {}

  async findAll(filter: FilterOpportunitiesDto) {
    const page = filter.page || 1;
    const limit = filter.limit || 12;
    const skip = (page - 1) * limit;

    const where: Prisma.OpportunityWhereInput = {
      status: OpportunityStatus.ACTIVE,
      dateExpiration: { gte: new Date() },
    };

    if (filter.categorie) {
      where.categorie = filter.categorie;
    }
    if (filter.localisation) {
      where.localisation = { contains: filter.localisation, mode: 'insensitive' };
    }
    if (filter.typeContrat) {
      where.typeContrat = { contains: filter.typeContrat, mode: 'insensitive' };
    }
    if (filter.search) {
      where.OR = [
        { titre: { contains: filter.search, mode: 'insensitive' } },
        { organisation: { contains: filter.search, mode: 'insensitive' } },
        { description: { contains: filter.search, mode: 'insensitive' } },
      ];
    }

    const [total, data] = await Promise.all([
      this.prisma.opportunity.count({ where }),
      this.prisma.opportunity.findMany({
        where,
        orderBy: [{ dateExpiration: 'asc' }, { createdAt: 'desc' }],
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

  async findById(id: string) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id },
    });

    if (!opportunity) {
      throw new NotFoundException('Opportunité introuvable.');
    }

    return opportunity;
  }

  async findPublicById(id: string) {
    const opportunity = await this.findById(id);
    if (
      opportunity.status !== OpportunityStatus.ACTIVE ||
      (opportunity.dateExpiration && opportunity.dateExpiration < new Date())
    ) {
      throw new NotFoundException('Opportunité introuvable ou expirée.');
    }
    return opportunity;
  }

  async getMyFavorites(userId: string) {
    return this.prisma.opportunityFavorite.findMany({
      where: { userId },
      include: { opportunity: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findManaged(userId: string, userRole: UserRole) {
    const where: Prisma.OpportunityWhereInput =
      userRole === UserRole.ADMIN ? {} : { createdById: userId };

    const data = await this.prisma.opportunity.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return { data };
  }

  private assertCanManageOpportunity(
    opportunity: { createdById?: string | null },
    actor?: { id: string; role: UserRole },
  ): void {
    if (!actor || actor.role === UserRole.ADMIN) {
      return;
    }
    if (!opportunity.createdById || opportunity.createdById !== actor.id) {
      throw new ForbiddenException(
        'Vous ne pouvez modifier ou supprimer que les opportunités publiées par votre organisation.',
      );
    }
  }

  async addFavorite(opportunityId: string, userId: string) {
    await this.findById(opportunityId);

    return this.prisma.opportunityFavorite.upsert({
      where: {
        opportunityId_userId: { opportunityId, userId },
      },
      create: { opportunityId, userId },
      update: {},
    });
  }

  async removeFavorite(opportunityId: string, userId: string) {
    const existing = await this.prisma.opportunityFavorite.findUnique({
      where: {
        opportunityId_userId: { opportunityId, userId },
      },
    });

    if (!existing) {
      throw new NotFoundException('Cette opportunité ne figure pas dans vos favoris.');
    }

    await this.prisma.opportunityFavorite.delete({
      where: {
        opportunityId_userId: { opportunityId, userId },
      },
    });

    return { message: 'Opportunité retirée des favoris.' };
  }

  async create(dto: CreateOpportunityDto, createdById?: string) {
    const created = await this.prisma.opportunity.create({
      data: {
        createdById: createdById ?? null,
        titre: dto.titre,
        organisation: dto.organisation,
        categorie: dto.categorie,
        description: dto.description,
        localisation: dto.localisation ?? null,
        typeContrat: dto.typeContrat ?? null,
        lienCandidature: dto.lienCandidature,
        dateExpiration: new Date(dto.dateExpiration),
        status: OpportunityStatus.ACTIVE,
      },
    });

    if (this.prisma.user?.findMany && this.prisma.notification?.createMany) {
      try {
        const beneficiaries = await this.prisma.user.findMany({
          where: {
            role: UserRole.BENEFICIAIRE,
            statutCompte: AccountStatus.ACTIVE,
          },
          select: { id: true, email: true, prenom: true, nom: true },
          take: 1000,
        });

        if (beneficiaries.length > 0) {
          const notifTitle = `Nouvelle opportunité : ${created.titre}`;
          const notifMessage = `${created.organisation} — ${created.categorie}`;

          await this.prisma.notification.createMany({
            data: beneficiaries.map((b) => ({
              userId: b.id,
              type: NotificationType.OPPORTUNITE,
              titre: notifTitle,
              message: notifMessage,
              data: { opportunityId: created.id },
            })),
          });

          if (this.mailService) {
            const mailSvc = this.mailService;
            void Promise.allSettled(
              beneficiaries
                .filter((b): b is typeof b & { email: string } => Boolean(b.email))
                .map((b) =>
                  mailSvc.sendNotificationEmail(
                    b.email,
                    `${b.prenom || ''} ${b.nom || ''}`.trim(),
                    notifTitle,
                    notifMessage,
                  ),
                ),
            );
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Échec non bloquant lors de la notification d’opportunité (${created.id}): ${message}`,
        );
      }
    }

    return created;
  }

  async update(
    id: string,
    dto: UpdateOpportunityDto,
    actor?: { id: string; role: UserRole },
  ) {
    const existing = await this.findById(id);
    this.assertCanManageOpportunity(existing, actor);

    return this.prisma.opportunity.update({
      where: { id },
      data: {
        ...(dto.titre !== undefined ? { titre: dto.titre } : {}),
        ...(dto.organisation !== undefined ? { organisation: dto.organisation } : {}),
        ...(dto.categorie !== undefined ? { categorie: dto.categorie } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.localisation !== undefined ? { localisation: dto.localisation } : {}),
        ...(dto.typeContrat !== undefined ? { typeContrat: dto.typeContrat } : {}),
        ...(dto.lienCandidature !== undefined
          ? { lienCandidature: dto.lienCandidature }
          : {}),
        ...(dto.dateExpiration !== undefined
          ? { dateExpiration: new Date(dto.dateExpiration) }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
    });
  }

  async remove(id: string, actor?: { id: string; role: UserRole }) {
    const existing = await this.findById(id);
    this.assertCanManageOpportunity(existing, actor);
    await this.prisma.opportunity.delete({ where: { id } });
    return { message: 'Opportunité supprimée.' };
  }

  /**
   * Tâche planifiée (F12) : archive automatiquement les opportunités expirées
   */
  @Cron('0 2 * * * *')
  async archiveExpiredOpportunities(): Promise<number> {
    const runUpdate = () =>
      this.prisma.opportunity.updateMany({
        where: {
          status: OpportunityStatus.ACTIVE,
          dateExpiration: { lt: new Date() },
        },
        data: {
          status: OpportunityStatus.EXPIRED,
        },
      });

    try {
      let result: { count: number };
      try {
        result = await runUpdate();
      } catch (firstErr) {
        if (!isTransientDatabaseError(firstErr)) {
          throw firstErr;
        }
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        result = await runUpdate();
      }

      if (result.count > 0) {
        this.logger.log(
          `Archivage automatique : ${result.count} opportunité(s) expirée(s) passée(s) au statut EXPIRED.`,
        );
      }

      return result.count;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isTransientDatabaseError(err)) {
        this.logger.warn(
          `[Cron F12] Archivage des opportunités reporté (réseau/base momentanément indisponible : ${msg}).`,
        );
        return 0;
      }
      this.logger.error(`[Cron F12] Échec archivage opportunités : ${msg}`);
      return 0;
    }
  }
}
