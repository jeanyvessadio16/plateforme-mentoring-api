import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SessionsService } from './sessions.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import {
  AccountStatus,
  NotificationType,
  ProgramStatus,
  RequestStatus,
  SessionStatus,
  UserRole,
} from '../../generated/prisma/client.js';

describe('SessionsService', () => {
  let service: SessionsService;

  const mockTx = {
    mentorshipSession: { create: vi.fn(), update: vi.fn() },
    availabilitySlot: { update: vi.fn() },
  };

  const mockPrisma = {
    mentorProfile: { findFirst: vi.fn(), findUnique: vi.fn() },
    mentorshipProgram: { findUnique: vi.fn(), findFirst: vi.fn() },
    mentorshipRequest: { findFirst: vi.fn() },
    availabilitySlot: { findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    mentorshipSession: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    notification: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (cb: (tx: typeof mockTx) => unknown) => cb(mockTx)),
  };

  const mockEmitter = { emit: vi.fn() };
  const mockSupabase = {
    uploadValidatedPublicImage: vi.fn(),
    removeOwnedPublicImageBestEffort: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: EventEmitter2, useValue: mockEmitter },
        { provide: SupabaseService, useValue: mockSupabase },
      ],
    }).compile();

    service = module.get<SessionsService>(SessionsService);
  });

  it('rejects overlapping sessions for the same mentor', async () => {
    mockPrisma.mentorProfile.findFirst.mockResolvedValue({ userId: 'mentor-1' });
    mockPrisma.mentorshipProgram.findFirst.mockResolvedValue({ id: 'prog-1' });
    mockPrisma.mentorshipRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      status: RequestStatus.ACCEPTED,
      program: { id: 'prog-1', status: ProgramStatus.ACTIVE },
    });
    mockPrisma.mentorProfile.findUnique.mockResolvedValue({
      statutValidation: AccountStatus.ACTIVE,
    });
    mockPrisma.mentorshipSession.findFirst.mockResolvedValue({ id: 'existing' });

    await expect(
      service.bookSession('mentee-1', UserRole.BENEFICIAIRE, {
        mentorId: 'mentor-1',
        titre: 'Point avancement',
        dateDebut: '2026-12-01T10:00:00.000Z',
        dateFin: '2026-12-01T11:00:00.000Z',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('deactivates non-recurring slot when booked and notifies both parties', async () => {
    mockPrisma.mentorProfile.findFirst.mockResolvedValue({ userId: 'mentor-1' });
    mockPrisma.mentorshipProgram.findFirst.mockResolvedValue({ id: 'prog-1' });
    mockPrisma.mentorshipRequest.findFirst.mockResolvedValue({
      id: 'req-1',
      status: RequestStatus.ACCEPTED,
      program: { id: 'prog-1', status: ProgramStatus.ACTIVE },
    });
    mockPrisma.mentorProfile.findUnique.mockResolvedValue({
      statutValidation: AccountStatus.ACTIVE,
    });
    mockPrisma.availabilitySlot.findUnique.mockResolvedValue({
      id: 'slot-1',
      mentorId: 'mentor-1',
      isActive: true,
      isRecurring: false,
    });
    mockPrisma.mentorshipSession.findFirst.mockResolvedValue(null);
    mockTx.mentorshipSession.create.mockResolvedValue({
      id: 'sess-1',
      titre: 'Coaching pitch',
      status: SessionStatus.SCHEDULED,
      mentor: { id: 'mentor-1', nom: 'Diallo', prenom: 'Awa' },
      mentee: { id: 'mentee-1', nom: 'Ndiaye', prenom: 'Ibrahima' },
    });
    mockTx.availabilitySlot.update.mockResolvedValue({});

    const res = await service.bookSession('mentee-1', UserRole.BENEFICIAIRE, {
      mentorId: 'mentor-1',
      slotId: 'slot-1',
      titre: 'Coaching pitch',
      dateDebut: '2026-12-01T10:00:00.000Z',
      dateFin: '2026-12-01T11:00:00.000Z',
    });

    expect(res.id).toBe('sess-1');
    expect(mockTx.availabilitySlot.update).toHaveBeenCalledWith({
      where: { id: 'slot-1' },
      data: { isActive: false },
    });
    expect(mockEmitter.emit).toHaveBeenCalledTimes(2);
  });

  it('reactivates non-recurring slot when session is cancelled', async () => {
    mockPrisma.mentorshipSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      titre: 'Coaching pitch',
      mentorId: 'mentor-1',
      menteeId: 'mentee-1',
      status: SessionStatus.SCHEDULED,
      slot: { id: 'slot-1', isRecurring: false },
    });
    mockTx.mentorshipSession.update.mockResolvedValue({
      id: 'sess-1',
      status: SessionStatus.CANCELLED,
    });

    const res = await service.cancelSession('mentee-1', UserRole.BENEFICIAIRE, 'sess-1');

    expect(res.status).toBe(SessionStatus.CANCELLED);
    expect(mockTx.availabilitySlot.update).toHaveBeenCalledWith({
      where: { id: 'slot-1' },
      data: { isActive: true },
    });
  });

  it('sends 24h reminders to both participants once and deduplicates existing reminders (F09/F15)', async () => {
    const inTwoHours = new Date(Date.now() + 2 * 60 * 60 * 1000);
    mockPrisma.mentorshipSession.findMany.mockResolvedValue([
      {
        id: 'sess-rem-1',
        mentorId: 'mentor-1',
        menteeId: 'mentee-1',
        titre: 'Atelier business plan',
        dateDebut: inTwoHours,
        mentor: { id: 'mentor-1', nom: 'Diallo', prenom: 'Awa' },
        mentee: { id: 'mentee-1', nom: 'Ndiaye', prenom: 'Ibrahima' },
      },
    ]);
    mockPrisma.notification.findMany.mockResolvedValue([
      { userId: 'mentor-1', data: { sessionId: 'sess-rem-1', reminder: '24h' } },
    ]);

    const emittedCount = await service.sendUpcomingSessionReminders();

    expect(emittedCount).toBe(1);
    expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
    expect(mockEmitter.emit).toHaveBeenCalledWith(
      'notification.create',
      expect.objectContaining({
        userId: 'mentee-1',
        type: NotificationType.ECHEANCE,
        data: { sessionId: 'sess-rem-1', reminder: '24h' },
      }),
    );
  });

  it('prevents mentor from overwriting session rating while allowing mentee rating', async () => {
    mockPrisma.mentorshipSession.findUnique.mockResolvedValue({
      id: 'sess-fb-1',
      titre: 'Point carrière',
      mentorId: 'mentor-1',
      menteeId: 'mentee-1',
      status: SessionStatus.COMPLETED,
      mentor: { id: 'mentor-1', nom: 'Diallo', prenom: 'Awa' },
      mentee: { id: 'mentee-1', nom: 'Ndiaye', prenom: 'Ibrahima' },
      program: null,
      slot: null,
    });
    mockPrisma.mentorshipSession.update.mockResolvedValue({ id: 'sess-fb-1', rating: 5 });

    await expect(
      service.submitFeedback('mentor-1', UserRole.MENTOR, 'sess-fb-1', {
        feedback: 'Très bonne progression',
        rating: 5,
      }),
    ).rejects.toThrow(ForbiddenException);

    await service.submitFeedback('mentor-1', UserRole.MENTOR, 'sess-fb-1', {
      feedback: 'Très bonne progression',
    });
    expect(mockPrisma.mentorshipSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-fb-1' },
      data: { feedbackMentor: 'Très bonne progression' },
    });

    await service.submitFeedback('mentee-1', UserRole.BENEFICIAIRE, 'sess-fb-1', {
      feedback: 'Séance très utile',
      rating: 5,
    });
    expect(mockPrisma.mentorshipSession.update).toHaveBeenLastCalledWith({
      where: { id: 'sess-fb-1' },
      data: { feedbackMentee: 'Séance très utile', rating: 5 },
    });
  });

  it('blocks beneficiary from booking a session until the mentor or expert accepts the mentorship request', async () => {
    mockPrisma.mentorProfile.findFirst.mockResolvedValue({ userId: 'mentor-1' });
    mockPrisma.mentorshipProgram.findFirst.mockResolvedValue(null);
    mockPrisma.mentorshipRequest.findFirst.mockResolvedValue(null);

    await expect(
      service.bookSession('mentee-1', UserRole.BENEFICIAIRE, {
        mentorId: 'mentor-1',
        titre: 'Première séance',
        dateDebut: '2026-12-05T14:00:00.000Z',
        dateFin: '2026-12-05T15:00:00.000Z',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Une fois la demande acceptée, la réservation est autorisée et rattachée automatiquement au parcours actif
    mockPrisma.mentorshipRequest.findFirst.mockResolvedValue({
      id: 'req-accepted',
      status: RequestStatus.ACCEPTED,
      program: { id: 'prog-accepted', status: ProgramStatus.ACTIVE },
    });
    mockPrisma.mentorProfile.findUnique.mockResolvedValue({
      statutValidation: AccountStatus.ACTIVE,
    });
    mockPrisma.mentorshipSession.findFirst.mockResolvedValue(null);
    mockTx.mentorshipSession.create.mockResolvedValue({
      id: 'sess-ok',
      programId: 'prog-accepted',
      titre: 'Première séance',
      status: SessionStatus.SCHEDULED,
      mentor: { id: 'mentor-1', nom: 'Diallo', prenom: 'Awa' },
      mentee: { id: 'mentee-1', nom: 'Ndiaye', prenom: 'Ibrahima' },
    });

    const created = await service.bookSession('mentee-1', UserRole.BENEFICIAIRE, {
      mentorId: 'mentor-1',
      titre: 'Première séance',
      dateDebut: '2026-12-05T14:00:00.000Z',
      dateFin: '2026-12-05T15:00:00.000Z',
    });

    expect(created.id).toBe('sess-ok');
    expect(mockTx.mentorshipSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          programId: 'prog-accepted',
          mentorId: 'mentor-1',
          menteeId: 'mentee-1',
        }),
      }),
    );

    // Refuse un créneau récurrent si la date choisie ne tombe pas le bon jour de la semaine
    mockPrisma.availabilitySlot.findUnique.mockResolvedValue({
      id: 'slot-monday',
      mentorId: 'mentor-1',
      isActive: true,
      isRecurring: true,
      dayOfWeek: 1, // Lundi
      specificDate: null,
    });

    // 2026-12-09 est un Mercredi (dayOfWeek = 3)
    await expect(
      service.bookSession('mentee-1', UserRole.BENEFICIAIRE, {
        mentorId: 'mentor-1',
        slotId: 'slot-monday',
        titre: 'Séance mauvais jour',
        dateDebut: '2026-12-09T10:00:00.000Z',
        dateFin: '2026-12-09T11:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('uploads session visual via SupabaseService and cleans up previous hosted visual', async () => {
    const oldHostedUrl =
      'https://example.supabase.co/storage/v1/object/public/plateforme-images/sessions/mentor-1/old.png';
    const newHostedUrl =
      'https://example.supabase.co/storage/v1/object/public/plateforme-images/sessions/mentor-1/new.webp';

    mockPrisma.mentorshipSession.findUnique.mockResolvedValue({
      id: 'sess-vis-1',
      mentorId: 'mentor-1',
      menteeId: 'mentee-1',
      imageUrl: oldHostedUrl,
      status: SessionStatus.SCHEDULED,
      slot: null,
    });
    mockSupabase.uploadValidatedPublicImage.mockResolvedValue(newHostedUrl);
    mockPrisma.mentorshipSession.update.mockResolvedValue({
      id: 'sess-vis-1',
      imageUrl: newHostedUrl,
    });

    const result = await service.updateSessionVisual(
      'mentor-1',
      UserRole.MENTOR,
      'sess-vis-1',
      { imageBase64: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' },
    );

    expect(result.imageUrl).toBe(newHostedUrl);
    expect(mockSupabase.uploadValidatedPublicImage).toHaveBeenCalledWith(
      expect.stringContaining('data:image/webp;base64,'),
      'sessions/mentor-1',
    );
    expect(mockSupabase.removeOwnedPublicImageBestEffort).toHaveBeenCalledWith(
      oldHostedUrl,
      'sessions/mentor-1',
    );
  });

  it('prevents a mentor from forging a session on behalf of another mentor or without an active relationship', async () => {
    mockPrisma.mentorProfile.findFirst.mockResolvedValue({ userId: 'victim-mentor' });

    await expect(
      service.bookSession('attacker-mentor', UserRole.MENTOR, {
        mentorId: 'victim-mentor',
        menteeId: 'victim-mentee',
        titre: 'Session forgée',
        dateDebut: '2026-12-10T10:00:00.000Z',
        dateFin: '2026-12-10T11:00:00.000Z',
      }),
    ).rejects.toThrow(ForbiddenException);

    mockPrisma.mentorshipProgram.findFirst.mockResolvedValue(null);
    mockPrisma.mentorshipRequest.findFirst.mockResolvedValue(null);

    await expect(
      service.bookSession('attacker-mentor', UserRole.MENTOR, {
        menteeId: 'unconnected-mentee',
        titre: 'Session sans relation acceptée',
        dateDebut: '2026-12-10T10:00:00.000Z',
        dateFin: '2026-12-10T11:00:00.000Z',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
