import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AdminService } from './admin.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import { UsersService } from '../users/users.service.js';
import { AccountStatus, UserRole } from '../../generated/prisma/client.js';

describe('AdminService', () => {
  let service: AdminService;
  const mockListAuthUsers = vi.fn();
  const mockUsersService = {
    deleteAccount: vi.fn(),
  };

  const mockPrisma = {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    userProfile: { count: vi.fn() },
    mentorProfile: { count: vi.fn() },
    matchingResult: { count: vi.fn() },
    mentorshipRequest: { count: vi.fn(), findMany: vi.fn() },
    mentorshipProgram: { count: vi.fn() },
    mentorshipSession: { count: vi.fn(), aggregate: vi.fn() },
    masterclass: { count: vi.fn() },
    masterclassRegistration: { count: vi.fn() },
    opportunity: { count: vi.fn(), findMany: vi.fn() },
    report: { count: vi.fn(), findMany: vi.fn() },
    matchingWeightConfig: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
  };

  const mockSupabase = {
    getAdminClient: vi.fn(() => ({
      auth: {
        admin: {
          updateUserById: vi.fn().mockResolvedValue({ error: null }),
          listUsers: mockListAuthUsers,
        },
      },
    })),
    createSignedUrl: vi.fn(),
  };

  const mockEmitter = { emit: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SupabaseService, useValue: mockSupabase },
        { provide: EventEmitter2, useValue: mockEmitter },
        { provide: UsersService, useValue: mockUsersService },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('rejects matching weights whose sum is not 1.0', async () => {
    await expect(
      service.updateMatchingWeights('admin-1', {
        expertiseWeight: 0.5,
        objectiveWeight: 0.5,
        sectorWeight: 0.5,
        availabilityWeight: 0.1,
        languageWeight: 0.1,
        formatWeight: 0.1,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('signs private CV paths in pending validations', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 'm1',
        email: 'mentor@example.com',
        nom: 'Ndiaye',
        prenom: 'Aissatou',
        role: 'MENTOR',
        statutCompte: AccountStatus.PENDING,
        pays: 'Sénégal',
        createdAt: new Date(),
        mentorProfile: {
          id: 'mp1',
          cvUrl: 'm1/cv-test.pdf',
        },
      },
    ]);
    mockSupabase.createSignedUrl.mockResolvedValue(
      'https://storage.supabase.co/signed-cv',
    );

    const res = await service.getPendingValidations();

    expect(mockSupabase.createSignedUrl).toHaveBeenCalledWith(
      'mentor-documents',
      'm1/cv-test.pdf',
      3600,
    );
    expect(res[0].mentorProfile?.signedCvUrl).toBe(
      'https://storage.supabase.co/signed-cv',
    );
  });

  it('neutralizes CSV formula injection in user export', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 'u1',
        email: 'bad@example.com',
        nom: '=CMD()',
        prenom: 'Test',
        role: 'BENEFICIAIRE',
        statutCompte: AccountStatus.ACTIVE,
        pays: 'Sénégal',
        age: 22,
        sexe: null,
        milieuResidence: null,
        situationHandicap: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const res = await service.exportUsers('csv');
    const text = res.buffer.toString('utf-8');

    expect(text).toContain("'=CMD()");
  });

  it('generates PDF buffer for impact report export', async () => {
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.userProfile.count.mockResolvedValue(0);
    mockPrisma.mentorProfile.count.mockResolvedValue(0);
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.matchingResult.count.mockResolvedValue(0);
    mockPrisma.mentorshipRequest.count.mockResolvedValue(0);
    mockPrisma.mentorshipProgram.count.mockResolvedValue(0);
    mockPrisma.mentorshipSession.count.mockResolvedValue(0);
    mockPrisma.mentorshipSession.aggregate.mockResolvedValue({ _avg: { rating: null } });
    mockPrisma.masterclass.count.mockResolvedValue(0);
    mockPrisma.masterclassRegistration.count.mockResolvedValue(0);
    mockPrisma.opportunity.count.mockResolvedValue(0);
    mockPrisma.report.count.mockResolvedValue(0);

    const pdf = await service.exportImpactReport('pdf');

    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.buffer.subarray(0, 4).toString('utf-8')).toBe('%PDF');

    const xlsx = await service.exportImpactReport('xlsx');
    expect(xlsx.contentType).toContain('spreadsheetml.sheet');
    expect(xlsx.buffer.subarray(0, 2).toString('utf-8')).toBe('PK');
  });

  it('generates branded Excel and PDF tables for user directory export', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 'u1',
        email: 'awa@example.com',
        telephone: '+221770000000',
        nom: 'Diallo',
        prenom: 'Awa',
        role: UserRole.MENTOR,
        statutCompte: AccountStatus.ACTIVE,
        pays: 'Sénégal',
        age: 31,
        sexe: 'FEMME',
        milieuResidence: 'URBAIN',
        situationHandicap: false,
        createdAt: new Date('2026-03-15T10:30:00.000Z'),
      },
    ]);

    const xlsx = await service.exportUsers('xlsx');
    expect(xlsx.contentType).toContain('spreadsheetml.sheet');
    expect(xlsx.buffer.subarray(0, 2).toString('utf-8')).toBe('PK');

    const pdf = await service.exportUsers('pdf');
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.buffer.subarray(0, 4).toString('utf-8')).toBe('%PDF');
  });

  it('sets PENDING status for MENTOR, EXPERT, and PARTENAIRE during syncAuthUsers', async () => {
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.user.create.mockResolvedValue({});
    mockListAuthUsers.mockResolvedValue({
      data: {
        users: [
          { id: 'u-ben', email: 'ben@example.com', user_metadata: { role: 'BENEFICIAIRE' } },
          { id: 'u-exp', email: 'exp@example.com', user_metadata: { role: 'EXPERT' } },
          { id: 'u-par', email: 'par@example.com', user_metadata: { role: 'PARTENAIRE' } },
        ],
      },
      error: null,
    });

    const res = await service.syncAuthUsers();

    expect(res.syncedCount).toBe(3);
    expect(mockPrisma.user.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          role: UserRole.BENEFICIAIRE,
          statutCompte: AccountStatus.ACTIVE,
        }),
      }),
    );
    expect(mockPrisma.user.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          role: UserRole.EXPERT,
          statutCompte: AccountStatus.PENDING,
        }),
      }),
    );
    expect(mockPrisma.user.create).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        data: expect.objectContaining({
          role: UserRole.PARTENAIRE,
          statutCompte: AccountStatus.PENDING,
        }),
      }),
    );
  });

  it('prevents admin self-deletion and delegates target deletion to UsersService.deleteAccount', async () => {
    await expect(service.deleteUser('admin-1', 'admin-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(mockUsersService.deleteAccount).not.toHaveBeenCalled();

    mockUsersService.deleteAccount.mockResolvedValue({
      message: 'Compte et documents associés supprimés avec succès.',
    });

    const res = await service.deleteUser('admin-1', 'user-42');
    expect(mockUsersService.deleteAccount).toHaveBeenCalledWith('user-42');
    expect(res.message).toContain('supprimés');
  });

  it('prevents admin from suspending or demoting their own account', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'admin-1',
      role: UserRole.ADMIN,
      statutCompte: AccountStatus.ACTIVE,
      mentorProfile: null,
    });

    await expect(
      service.updateUserStatus('admin-1', 'admin-1', {
        status: AccountStatus.SUSPENDED,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateUserRole('admin-1', 'admin-1', UserRole.BENEFICIAIRE),
    ).rejects.toThrow(BadRequestException);
  });

  it('includes enterprisesCount and trainingOpportunitiesCount in F17 stats KPIs', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        role: UserRole.PARTENAIRE,
        statutCompte: AccountStatus.ACTIVE,
        sexe: null,
        milieuResidence: null,
        situationHandicap: false,
        pays: 'Sénégal',
        age: null,
        createdAt: new Date(),
      },
    ]);
    mockPrisma.userProfile.count.mockResolvedValue(1);
    mockPrisma.mentorProfile.count.mockResolvedValue(1);
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.matchingResult.count.mockResolvedValue(2);
    mockPrisma.mentorshipRequest.count.mockResolvedValue(1);
    mockPrisma.mentorshipProgram.count.mockResolvedValue(1);
    mockPrisma.mentorshipSession.count.mockResolvedValue(1);
    mockPrisma.mentorshipSession.aggregate.mockResolvedValue({ _avg: { rating: 4.5 } });
    mockPrisma.masterclass.count.mockResolvedValue(2);
    mockPrisma.masterclassRegistration.count.mockResolvedValue(10);
    mockPrisma.opportunity.count.mockResolvedValue(3);
    mockPrisma.opportunity.findMany.mockResolvedValue([
      { organisation: 'Sonatel' },
      { organisation: 'Wave' },
    ]);
    mockPrisma.report.count.mockResolvedValue(0);

    const stats = await service.getStats();
    expect(stats.kpis.enterprisesCount).toBe(2);
    expect(stats.kpis.activePartnersCount).toBe(1);
    expect(stats.kpis.trainingOpportunitiesCount).toBe(3);
  });
});
