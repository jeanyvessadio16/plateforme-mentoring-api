import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  PrismaService,
  isTransientDatabaseError,
} from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import { GoogleCalendarService } from '../google-calendar/google-calendar.service.js';
import {
  AccountStatus,
  NotificationType,
  ProgramStatus,
  RequestStatus,
  SessionStatus,
  UserRole,
  type Prisma,
} from '../../generated/prisma/client.js';
import {
  NOTIFICATION_CREATE_EVENT,
  type CreateNotificationEvent,
} from '../notifications/notifications.service.js';
import type { CreateSlotDto } from './dto/create-slot.dto.js';
import type { UpdateSlotDto } from './dto/update-slot.dto.js';
import type { BookSessionDto } from './dto/book-session.dto.js';
import type { RescheduleSessionDto } from './dto/reschedule-session.dto.js';
import type { UpdateSessionVisualDto } from './dto/update-session-visual.dto.js';
import type { CompleteSessionDto } from './dto/complete-session.dto.js';
import type { SessionFeedbackDto } from './dto/session-feedback.dto.js';
import type { ListSessionsDto } from './dto/list-sessions.dto.js';

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly googleCalendarService?: GoogleCalendarService,
    @Optional() private readonly supabaseService?: SupabaseService,
  ) {}

  private emitNotification(payload: CreateNotificationEvent): void {
    this.eventEmitter.emit(NOTIFICATION_CREATE_EVENT, payload);
  }

  private assertValidTimeWindow(startTime: string, endTime: string) {
    if (startTime >= endTime) {
      throw new BadRequestException(
        'L’heure de fin (endTime) doit être postérieure à l’heure de début (startTime).',
      );
    }
  }

  private assertValidDateRange(start: Date, end: Date) {
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Dates de session invalides.');
    }
    if (start >= end) {
      throw new BadRequestException(
        'La date de fin (dateFin) doit être postérieure à la date de début (dateDebut).',
      );
    }
  }

  private async resolveMentorUserId(mentorIdOrProfileId: string): Promise<string> {
    const profile = await this.prisma.mentorProfile.findFirst({
      where: {
        OR: [{ userId: mentorIdOrProfileId }, { id: mentorIdOrProfileId }],
      },
      select: { userId: true, statutValidation: true },
    });

    if (profile) {
      return profile.userId;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: mentorIdOrProfileId },
      select: { id: true, role: true },
    });

    if (!user) {
      throw new NotFoundException('Mentor ou expert introuvable.');
    }

    return user.id;
  }

  private async assertNoMentorOverlap(
    mentorId: string,
    dateDebut: Date,
    dateFin: Date,
    excludeSessionId?: string,
  ) {
    const conflict = await this.prisma.mentorshipSession.findFirst({
      where: {
        mentorId,
        status: { in: [SessionStatus.SCHEDULED, SessionStatus.RESCHEDULED] },
        dateDebut: { lt: dateFin },
        dateFin: { gt: dateDebut },
        ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      },
      select: { id: true, dateDebut: true, dateFin: true },
    });

    if (conflict) {
      throw new ConflictException(
        'Le mentor possède déjà une session programmée sur ce créneau horaire.',
      );
    }
  }

  // ==========================================
  // DISPONIBILITÉS (SLOTS)
  // ==========================================

  async createSlot(mentorId: string, dto: CreateSlotDto) {
    this.assertValidTimeWindow(dto.startTime, dto.endTime);

    const isRecurring = dto.isRecurring ?? true;
    if (isRecurring && dto.dayOfWeek === undefined) {
      throw new BadRequestException(
        'dayOfWeek est obligatoire pour un créneau récurrent.',
      );
    }
    if (!isRecurring && !dto.specificDate) {
      throw new BadRequestException(
        'specificDate est obligatoire pour un créneau ponctuel.',
      );
    }

    return this.prisma.availabilitySlot.create({
      data: {
        mentorId,
        dayOfWeek: dto.dayOfWeek ?? null,
        startTime: dto.startTime,
        endTime: dto.endTime,
        specificDate: dto.specificDate ? new Date(dto.specificDate) : null,
        isRecurring,
      },
    });
  }

  async getMySlots(mentorId: string) {
    return this.prisma.availabilitySlot.findMany({
      where: { mentorId },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
  }

  async getMentorSlots(mentorIdOrProfileId: string) {
    const mentorUserId = await this.resolveMentorUserId(mentorIdOrProfileId);
    return this.prisma.availabilitySlot.findMany({
      where: {
        mentorId: mentorUserId,
        isActive: true,
      },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
  }

  async updateSlot(
    userId: string,
    userRole: UserRole,
    slotId: string,
    dto: UpdateSlotDto,
  ) {
    const slot = await this.prisma.availabilitySlot.findUnique({
      where: { id: slotId },
    });

    if (!slot) {
      throw new NotFoundException('Créneau introuvable.');
    }

    if (slot.mentorId !== userId && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Vous ne pouvez modifier que vos propres créneaux.');
    }

    const nextStart = dto.startTime ?? slot.startTime;
    const nextEnd = dto.endTime ?? slot.endTime;
    this.assertValidTimeWindow(nextStart, nextEnd);

    return this.prisma.availabilitySlot.update({
      where: { id: slotId },
      data: {
        ...(dto.dayOfWeek !== undefined ? { dayOfWeek: dto.dayOfWeek } : {}),
        ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
        ...(dto.endTime !== undefined ? { endTime: dto.endTime } : {}),
        ...(dto.specificDate !== undefined
          ? { specificDate: new Date(dto.specificDate) }
          : {}),
        ...(dto.isRecurring !== undefined ? { isRecurring: dto.isRecurring } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deleteSlot(userId: string, userRole: UserRole, slotId: string) {
    const slot = await this.prisma.availabilitySlot.findUnique({
      where: { id: slotId },
    });

    if (!slot) {
      throw new NotFoundException('Créneau introuvable.');
    }

    if (slot.mentorId !== userId && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Vous ne pouvez supprimer que vos propres créneaux.');
    }

    await this.prisma.availabilitySlot.delete({ where: { id: slotId } });
    return { message: 'Créneau supprimé.' };
  }

  // ==========================================
  // RÉSERVATION & GESTION DES SESSIONS (F09)
  // ==========================================

  async bookSession(userId: string, userRole: UserRole, dto: BookSessionDto) {
    const dateDebut = new Date(dto.dateDebut);
    const dateFin = new Date(dto.dateFin);
    this.assertValidDateRange(dateDebut, dateFin);

    let mentorId: string | undefined;
    let menteeId: string | undefined;
    let resolvedProgramId: string | null = dto.programId ?? null;

    if (dto.programId) {
      const program = await this.prisma.mentorshipProgram.findUnique({
        where: { id: dto.programId },
      });
      if (!program) {
        throw new NotFoundException('Parcours de mentoring introuvable.');
      }
      if (
        program.mentorId !== userId &&
        program.menteeId !== userId &&
        userRole !== UserRole.ADMIN
      ) {
        throw new ForbiddenException('Vous ne participez pas à ce parcours.');
      }
      if (program.status !== ProgramStatus.ACTIVE && userRole !== UserRole.ADMIN) {
        throw new BadRequestException(
          'Ce parcours de mentoring n’est plus actif pour réserver une nouvelle session.',
        );
      }
      mentorId = program.mentorId;
      menteeId = program.menteeId;
      resolvedProgramId = program.id;
    } else if (
      (userRole === UserRole.MENTOR || userRole === UserRole.EXPERT) &&
      dto.menteeId
    ) {
      if (dto.mentorId) {
        const requestedMentorId = await this.resolveMentorUserId(dto.mentorId);
        if (requestedMentorId !== userId) {
          throw new ForbiddenException(
            'Vous ne pouvez pas créer une session au nom d’un autre mentor ou expert.',
          );
        }
      }
      mentorId = userId;
      menteeId = dto.menteeId;
    } else if (dto.mentorId) {
      mentorId = await this.resolveMentorUserId(dto.mentorId);
      menteeId = userRole === UserRole.ADMIN && dto.menteeId ? dto.menteeId : userId;
    }

    if (!mentorId || !menteeId) {
      throw new BadRequestException(
        'Veuillez fournir programId, mentorId (côté bénéficiaire) ou menteeId (côté mentor).',
      );
    }

    if (mentorId === menteeId) {
      throw new BadRequestException(
        'Un utilisateur ne peut pas réserver une session avec lui-même.',
      );
    }

    // Règle métier & sécurité (F07 / F09) : une session ne peut être réservée
    // entre deux utilisateurs (hors intervention ADMIN) que s'il existe une demande
    // de mentorat acceptée ou un parcours actif entre eux.
    if (!resolvedProgramId) {
      const [activeProgram, acceptedRequest] = await Promise.all([
        this.prisma.mentorshipProgram.findFirst({
          where: {
            mentorId,
            menteeId,
            status: ProgramStatus.ACTIVE,
          },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        }),
        this.prisma.mentorshipRequest.findFirst({
          where: {
            mentorId,
            menteeId,
            status: RequestStatus.ACCEPTED,
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            program: { select: { id: true, status: true } },
          },
        }),
      ]);

      const hasValidAcceptedRequest = Boolean(
        acceptedRequest &&
          (!acceptedRequest.program ||
            acceptedRequest.program.status === ProgramStatus.ACTIVE),
      );

      if (
        userRole !== UserRole.ADMIN &&
        !activeProgram &&
        !hasValidAcceptedRequest
      ) {
        throw new ForbiddenException(
          'Une demande de mentorat acceptée ou un parcours actif entre le mentor et le bénéficiaire est requis pour planifier une session.',
        );
      }

      resolvedProgramId =
        activeProgram?.id ??
        (acceptedRequest?.program?.status === ProgramStatus.ACTIVE
          ? acceptedRequest.program.id
          : null);
    }

    // Vérifier que le mentor existe et n'est pas bloqué
    const mentorProfile = await this.prisma.mentorProfile.findUnique({
      where: { userId: mentorId },
      select: { statutValidation: true },
    });
    if (
      mentorProfile &&
      mentorProfile.statutValidation !== AccountStatus.ACTIVE &&
      userRole !== UserRole.ADMIN
    ) {
      throw new BadRequestException('Ce mentor n’est pas validé pour des sessions.');
    }

    let slot: {
      id: string;
      mentorId: string;
      isActive: boolean;
      isRecurring: boolean;
      dayOfWeek: number | null;
      specificDate: Date | null;
    } | null = null;
    if (dto.slotId) {
      slot = await this.prisma.availabilitySlot.findUnique({
        where: { id: dto.slotId },
        select: {
          id: true,
          mentorId: true,
          isActive: true,
          isRecurring: true,
          dayOfWeek: true,
          specificDate: true,
        },
      });
      if (!slot || slot.mentorId !== mentorId) {
        throw new NotFoundException('Créneau introuvable pour ce mentor.');
      }
      if (!slot.isActive) {
        throw new ConflictException('Ce créneau est déjà réservé ou inactif.');
      }
      if (
        slot.isRecurring &&
        slot.dayOfWeek !== null &&
        dateDebut.getUTCDay() !== slot.dayOfWeek &&
        dateDebut.getDay() !== slot.dayOfWeek
      ) {
        throw new BadRequestException(
          'La date sélectionnée ne correspond pas au jour de la semaine du créneau récurrent choisi.',
        );
      }
      if (!slot.isRecurring && slot.specificDate) {
        const expectedDate = slot.specificDate.toISOString().slice(0, 10);
        const chosenUtcDate = dateDebut.toISOString().slice(0, 10);
        const chosenLocalDate = `${dateDebut.getFullYear()}-${String(
          dateDebut.getMonth() + 1,
        ).padStart(2, '0')}-${String(dateDebut.getDate()).padStart(2, '0')}`;
        if (chosenUtcDate !== expectedDate && chosenLocalDate !== expectedDate) {
          throw new BadRequestException(
            `Ce créneau ponctuel est uniquement réservable à la date du ${expectedDate}.`,
          );
        }
      }
    }

    await this.assertNoMentorOverlap(mentorId, dateDebut, dateFin);

    let resolvedImageUrl: string | null = dto.imageUrl?.trim() || null;
    if (dto.imageBase64?.trim() && this.supabaseService) {
      resolvedImageUrl = await this.supabaseService.uploadValidatedPublicImage(
        dto.imageBase64,
        `sessions/${mentorId}`,
      );
    }

    const session = await this.prisma.$transaction(async (tx) => {
      const created = await tx.mentorshipSession.create({
        data: {
          programId: resolvedProgramId,
          slotId: dto.slotId ?? null,
          mentorId,
          menteeId,
          titre: dto.titre,
          dateDebut,
          dateFin,
          imageUrl: resolvedImageUrl,
          meetingUrl: dto.meetingUrl ?? null,
          notes: dto.notes ?? null,
          status: SessionStatus.SCHEDULED,
        },
        include: {
          mentor: { select: { id: true, nom: true, prenom: true, email: true } },
          mentee: { select: { id: true, nom: true, prenom: true, email: true } },
        },
      });

      if (slot && !slot.isRecurring) {
        await tx.availabilitySlot.update({
          where: { id: slot.id },
          data: { isActive: false },
        });
      }

      return created;
    });

    let finalSession: typeof session & {
      googleEventId?: string | null;
      googleEventHtmlLink?: string | null;
      googleCalendarOwnerId?: string | null;
    } = session;

    if (this.googleCalendarService) {
      const calendarSync = await this.googleCalendarService.syncSessionCreation({
        sessionId: session.id,
        mentorId,
        menteeId,
        titre: dto.titre,
        notes: dto.notes ?? null,
        dateDebut,
        dateFin,
        existingMeetingUrl: session.meetingUrl,
        mentorEmail: session.mentor.email,
        mentorName: `${session.mentor.prenom} ${session.mentor.nom}`.trim(),
        menteeEmail: session.mentee.email,
        menteeName: `${session.mentee.prenom} ${session.mentee.nom}`.trim(),
      });

      if (calendarSync.synced) {
        finalSession = {
          ...session,
          meetingUrl: calendarSync.meetingUrl ?? session.meetingUrl,
          googleEventId: calendarSync.googleEventId ?? null,
          googleEventHtmlLink: calendarSync.googleEventHtmlLink ?? null,
          googleCalendarOwnerId: calendarSync.googleCalendarOwnerId ?? null,
        };
      }
    }

    const formattedDate = dateDebut.toISOString();
    const meetSuffix = finalSession.meetingUrl
      ? ` · Visio : ${finalSession.meetingUrl}`
      : '';
    this.emitNotification({
      userId: mentorId,
      type: NotificationType.RENDEZ_VOUS,
      titre: 'Nouvelle session planifiée',
      message: `Session "${dto.titre}" confirmée avec ${session.mentee.prenom} ${session.mentee.nom} (${formattedDate})${meetSuffix}.`,
      data: { sessionId: session.id },
    });
    this.emitNotification({
      userId: menteeId,
      type: NotificationType.RENDEZ_VOUS,
      titre: 'Session confirmée',
      message: `Votre session "${dto.titre}" avec ${session.mentor.prenom} ${session.mentor.nom} est confirmée (${formattedDate})${meetSuffix}.`,
      data: { sessionId: session.id },
    });

    const { email: _mentorEmail, ...safeMentor } = finalSession.mentor;
    const { email: _menteeEmail, ...safeMentee } = finalSession.mentee;
    return {
      ...finalSession,
      mentor: safeMentor,
      mentee: safeMentee,
    };
  }

  async listSessions(userId: string, query: ListSessionsDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.MentorshipSessionWhereInput = {
      OR: [{ mentorId: userId }, { menteeId: userId }],
    };

    if (query.status) {
      where.status = query.status;
    }

    if (query.upcomingOnly) {
      where.dateDebut = { gte: new Date() };
    }

    const [total, data] = await Promise.all([
      this.prisma.mentorshipSession.count({ where }),
      this.prisma.mentorshipSession.findMany({
        where,
        include: {
          mentor: { select: { id: true, nom: true, prenom: true } },
          mentee: { select: { id: true, nom: true, prenom: true } },
          program: { select: { id: true, titre: true } },
        },
        orderBy: { dateDebut: 'asc' },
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

  private async getAuthorizedSession(
    userId: string,
    userRole: UserRole,
    sessionId: string,
  ) {
    const session = await this.prisma.mentorshipSession.findUnique({
      where: { id: sessionId },
      include: {
        mentor: { select: { id: true, nom: true, prenom: true, email: true } },
        mentee: { select: { id: true, nom: true, prenom: true, email: true } },
        program: { select: { id: true, titre: true } },
        slot: true,
      },
    });

    if (!session) {
      throw new NotFoundException('Session introuvable.');
    }

    if (
      session.mentorId !== userId &&
      session.menteeId !== userId &&
      userRole !== UserRole.ADMIN
    ) {
      throw new ForbiddenException('Vous n’avez pas accès à cette session.');
    }

    return session;
  }

  private stripParticipantEmails<T extends { mentor?: { email?: string; [k: string]: unknown } | null; mentee?: { email?: string; [k: string]: unknown } | null }>(session: T) {
    const safeMentor = session.mentor
      ? (({ email: _e, ...rest }) => rest)(session.mentor)
      : session.mentor;
    const safeMentee = session.mentee
      ? (({ email: _e, ...rest }) => rest)(session.mentee)
      : session.mentee;
    return {
      ...session,
      mentor: safeMentor,
      mentee: safeMentee,
    };
  }

  async getSessionById(userId: string, userRole: UserRole, sessionId: string) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);
    return this.stripParticipantEmails(session);
  }

  async rescheduleSession(
    userId: string,
    userRole: UserRole,
    sessionId: string,
    dto: RescheduleSessionDto,
  ) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);

    if (
      session.status === SessionStatus.CANCELLED ||
      session.status === SessionStatus.COMPLETED
    ) {
      throw new BadRequestException(
        'Une session annulée ou terminée ne peut plus être reportée.',
      );
    }

    const dateDebut = new Date(dto.dateDebut);
    const dateFin = new Date(dto.dateFin);
    this.assertValidDateRange(dateDebut, dateFin);
    await this.assertNoMentorOverlap(session.mentorId, dateDebut, dateFin, sessionId);

    let nextImageUrl: string | null | undefined = undefined;
    if (dto.imageBase64?.trim() && this.supabaseService) {
      nextImageUrl = await this.supabaseService.uploadValidatedPublicImage(
        dto.imageBase64,
        `sessions/${session.mentorId}`,
      );
    } else if (dto.imageUrl !== undefined) {
      nextImageUrl = dto.imageUrl?.trim() || null;
    }

    const updated = await this.prisma.mentorshipSession.update({
      where: { id: sessionId },
      data: {
        dateDebut,
        dateFin,
        status: SessionStatus.RESCHEDULED,
        ...(nextImageUrl !== undefined ? { imageUrl: nextImageUrl } : {}),
        ...(dto.meetingUrl !== undefined ? { meetingUrl: dto.meetingUrl } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });

    if (
      nextImageUrl !== undefined &&
      session.imageUrl &&
      session.imageUrl !== nextImageUrl &&
      this.supabaseService
    ) {
      await this.supabaseService.removeOwnedPublicImageBestEffort(
        session.imageUrl,
        `sessions/${session.mentorId}`,
      );
    }

    if (
      this.googleCalendarService &&
      session.googleEventId &&
      session.googleCalendarOwnerId
    ) {
      await this.googleCalendarService.syncSessionReschedule({
        googleCalendarOwnerId: session.googleCalendarOwnerId,
        googleEventId: session.googleEventId,
        titre: updated.titre,
        notes: updated.notes,
        dateDebut,
        dateFin,
        meetingUrl: updated.meetingUrl,
      });
    }

    const otherParticipant =
      userId === session.mentorId ? session.menteeId : session.mentorId;
    this.emitNotification({
      userId: otherParticipant,
      type: NotificationType.RENDEZ_VOUS,
      titre: 'Session reportée',
      message: `La session "${session.titre}" a été reprogrammée au ${dateDebut.toISOString()}.`,
      data: { sessionId },
    });

    return updated;
  }

  async cancelSession(userId: string, userRole: UserRole, sessionId: string) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);

    if (session.status === SessionStatus.COMPLETED) {
      throw new BadRequestException('Une session déjà terminée ne peut pas être annulée.');
    }
    if (session.status === SessionStatus.CANCELLED) {
      throw new BadRequestException('Cette session est déjà annulée.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.mentorshipSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.CANCELLED },
      });

      if (session.slot && !session.slot.isRecurring) {
        await tx.availabilitySlot.update({
          where: { id: session.slot.id },
          data: { isActive: true },
        });
      }

      return cancelled;
    });

    if (
      this.googleCalendarService &&
      session.googleEventId &&
      session.googleCalendarOwnerId
    ) {
      await this.googleCalendarService.syncSessionCancellation({
        googleCalendarOwnerId: session.googleCalendarOwnerId,
        googleEventId: session.googleEventId,
      });
    }

    const otherParticipant =
      userId === session.mentorId ? session.menteeId : session.mentorId;
    this.emitNotification({
      userId: otherParticipant,
      type: NotificationType.RENDEZ_VOUS,
      titre: 'Session annulée',
      message: `La session "${session.titre}" a été annulée.`,
      data: { sessionId },
    });

    return updated;
  }

  async completeSession(
    userId: string,
    userRole: UserRole,
    sessionId: string,
    dto: CompleteSessionDto,
  ) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);

    if (session.mentorId !== userId && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Seul le mentor ou un administrateur peut clôturer la session.',
      );
    }

    if (session.status === SessionStatus.CANCELLED) {
      throw new BadRequestException(
        'Une session annulée ne peut pas être marquée comme terminée.',
      );
    }

    return this.prisma.mentorshipSession.update({
      where: { id: sessionId },
      data: {
        status: SessionStatus.COMPLETED,
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
  }

  async updateSessionVisual(
    userId: string,
    userRole: UserRole,
    sessionId: string,
    dto: UpdateSessionVisualDto,
  ) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);

    if (session.mentorId !== userId && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Seul le mentor ou expert animant la session peut modifier ou supprimer son visuel.',
      );
    }

    let nextImageUrl: string | null = null;
    if (dto.imageBase64?.trim()) {
      if (!this.supabaseService) {
        throw new BadRequestException(
          'Le service de stockage des images est indisponible.',
        );
      }
      nextImageUrl = await this.supabaseService.uploadValidatedPublicImage(
        dto.imageBase64,
        `sessions/${session.mentorId}`,
      );
    } else if (dto.imageUrl !== undefined) {
      nextImageUrl = dto.imageUrl?.trim() || null;
    }

    const updated = await this.prisma.mentorshipSession.update({
      where: { id: sessionId },
      data: { imageUrl: nextImageUrl },
      include: {
        mentor: { select: { id: true, nom: true, prenom: true } },
        mentee: { select: { id: true, nom: true, prenom: true } },
        program: { select: { id: true, titre: true } },
      },
    });

    if (
      session.imageUrl &&
      session.imageUrl !== nextImageUrl &&
      this.supabaseService
    ) {
      await this.supabaseService.removeOwnedPublicImageBestEffort(
        session.imageUrl,
        `sessions/${session.mentorId}`,
      );
    }

    return updated;
  }

  async syncSessionToCalendar(
    userId: string,
    userRole: UserRole,
    sessionId: string,
  ) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);
    if (
      session.status === SessionStatus.CANCELLED ||
      session.status === SessionStatus.COMPLETED
    ) {
      throw new BadRequestException(
        'Seules les sessions à venir (planifiées ou reprogrammées) peuvent être synchronisées vers Google Agenda.',
      );
    }

    if (!this.googleCalendarService) {
      throw new BadRequestException(
        'Le service Google Agenda n’est pas activé.',
      );
    }

    if (session.googleEventId && session.googleCalendarOwnerId) {
      const updatedOk = await this.googleCalendarService.syncSessionReschedule({
        googleCalendarOwnerId: session.googleCalendarOwnerId,
        googleEventId: session.googleEventId,
        titre: session.titre,
        notes: session.notes,
        dateDebut: session.dateDebut,
        dateFin: session.dateFin,
        meetingUrl: session.meetingUrl,
      });

      if (!updatedOk) {
        throw new BadRequestException(
          'Impossible de mettre à jour cet événement sur Google Agenda. Vérifiez votre connexion Google.',
        );
      }

      const refreshed = await this.getAuthorizedSession(userId, userRole, sessionId);
      return this.stripParticipantEmails(refreshed);
    }

    const syncRes = await this.googleCalendarService.syncSessionCreation({
      sessionId: session.id,
      mentorId: session.mentorId,
      menteeId: session.menteeId,
      titre: session.titre,
      notes: session.notes,
      dateDebut: session.dateDebut,
      dateFin: session.dateFin,
      existingMeetingUrl: session.meetingUrl,
      mentorEmail: session.mentor.email,
      mentorName: `${session.mentor.prenom} ${session.mentor.nom}`.trim(),
      menteeEmail: session.mentee.email,
      menteeName: `${session.mentee.prenom} ${session.mentee.nom}`.trim(),
      preferredOwnerUserId: userId,
    });

    if (!syncRes.synced) {
      throw new BadRequestException(
        'Veuillez d’abord connecter votre compte Google Agenda pour synchroniser cette session.',
      );
    }

    const refreshed = await this.getAuthorizedSession(userId, userRole, sessionId);
    return this.stripParticipantEmails(refreshed);
  }

  async submitFeedback(
    userId: string,
    userRole: UserRole,
    sessionId: string,
    dto: SessionFeedbackDto,
  ) {
    const session = await this.getAuthorizedSession(userId, userRole, sessionId);

    if (dto.feedback === undefined && dto.rating === undefined) {
      throw new BadRequestException(
        'Veuillez renseigner un commentaire (feedback) ou une note (rating).',
      );
    }

    if (
      session.status !== SessionStatus.COMPLETED &&
      userRole !== UserRole.ADMIN
    ) {
      throw new BadRequestException(
        'Le retour d’expérience et la note ne peuvent être soumis qu’après clôture de la session.',
      );
    }

    if (
      dto.rating !== undefined &&
      userId !== session.menteeId &&
      userRole !== UserRole.ADMIN
    ) {
      throw new ForbiddenException(
        'Seul le bénéficiaire accompagné peut attribuer une note de satisfaction à la session.',
      );
    }

    const data: Prisma.MentorshipSessionUpdateInput = {};
    if (userId === session.mentorId && dto.feedback !== undefined) {
      data.feedbackMentor = dto.feedback;
    } else if (userId === session.menteeId && dto.feedback !== undefined) {
      data.feedbackMentee = dto.feedback;
    }

    if (dto.rating !== undefined) {
      data.rating = dto.rating;
    }

    return this.prisma.mentorshipSession.update({
      where: { id: sessionId },
      data,
    });
  }

  /**
   * Tâche planifiée (F09 / F15) : rappelle les sessions prévues dans les prochaines 24h
   */
  @Cron('0 7 * * * *')
  async sendUpcomingSessionReminders(): Promise<number> {
    try {
      const now = new Date();
      const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const fortyEightHoursAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);

      const upcomingSessions = await this.prisma.mentorshipSession.findMany({
        where: {
          status: { in: [SessionStatus.SCHEDULED, SessionStatus.RESCHEDULED] },
          dateDebut: { gte: now, lte: in24Hours },
          mentor: { statutCompte: AccountStatus.ACTIVE },
          mentee: { statutCompte: AccountStatus.ACTIVE },
        },
        include: {
          mentor: { select: { id: true, nom: true, prenom: true } },
          mentee: { select: { id: true, nom: true, prenom: true } },
        },
      });

      if (upcomingSessions.length === 0) {
        return 0;
      }

      const recentReminders = await this.prisma.notification.findMany({
        where: {
          type: NotificationType.ECHEANCE,
          createdAt: { gte: fortyEightHoursAgo },
        },
        select: { userId: true, data: true },
      });

      const sentKeys = new Set<string>();
      for (const notif of recentReminders) {
        const payload = notif.data as Record<string, unknown> | null;
        const sessionId =
          payload && typeof payload.sessionId === 'string' ? payload.sessionId : null;
        if (sessionId) {
          sentKeys.add(`${notif.userId}:${sessionId}`);
        }
      }

      let emittedCount = 0;
      for (const session of upcomingSessions) {
        const dateStr = session.dateDebut.toISOString();

        if (!sentKeys.has(`${session.mentorId}:${session.id}`)) {
          this.emitNotification({
            userId: session.mentorId,
            type: NotificationType.ECHEANCE,
            titre: 'Rappel de session à venir',
            message: `Votre session "${session.titre}" avec ${session.mentee.prenom} ${session.mentee.nom} est prévue dans moins de 24h (${dateStr}).`,
            data: { sessionId: session.id, reminder: '24h' },
          });
          sentKeys.add(`${session.mentorId}:${session.id}`);
          emittedCount++;
        }

        if (!sentKeys.has(`${session.menteeId}:${session.id}`)) {
          this.emitNotification({
            userId: session.menteeId,
            type: NotificationType.ECHEANCE,
            titre: 'Rappel de session à venir',
            message: `Votre session "${session.titre}" avec ${session.mentor.prenom} ${session.mentor.nom} est prévue dans moins de 24h (${dateStr}).`,
            data: { sessionId: session.id, reminder: '24h' },
          });
          sentKeys.add(`${session.menteeId}:${session.id}`);
          emittedCount++;
        }
      }

      if (emittedCount > 0) {
        this.logger.log(
          `Rappels de sessions émis (F09/F15) : ${emittedCount} notification(s).`,
        );
      }

      return emittedCount;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isTransientDatabaseError(err)) {
        this.logger.warn(
          `[Cron F09] Rappels de sessions reportés (réseau/base momentanément indisponible : ${msg}).`,
        );
        return 0;
      }
      this.logger.error(`[Cron F09] Échec envoi rappels de sessions : ${msg}`);
      return 0;
    }
  }
}
