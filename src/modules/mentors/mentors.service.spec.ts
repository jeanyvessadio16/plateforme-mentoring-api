import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { MentorsService } from './mentors.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import { AccountStatus, MentorshipType } from '../../generated/prisma/client.js';

describe('MentorsService', () => {
  let service: MentorsService;

  const mockPrisma = {
    mentorProfile: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  const mockSupabase = {
    uploadValidatedPrivatePdf: vi.fn(),
    removeOwnedPrivateDocumentBestEffort: vi.fn(),
    createSignedUrl: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MentorsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SupabaseService, useValue: mockSupabase },
      ],
    }).compile();

    service = module.get<MentorsService>(MentorsService);
  });

  it('filters expertise, secteur and langue case-insensitively and partially (F06)', async () => {
    mockPrisma.mentorProfile.findMany.mockResolvedValue([
      {
        id: 'mp-1',
        userId: 'u-1',
        fonction: 'Directrice Financière',
        organisation: 'FinLab',
        anneesExperience: 8,
        expertises: ['Comptabilité & Finance', 'Levée de fonds'],
        secteurs: ['Finance & Banque'],
        langues: ['Français', 'Anglais'],
        statutValidation: AccountStatus.ACTIVE,
        isAvailable: true,
        user: { id: 'u-1', nom: 'Diop', prenom: 'Awa', pays: 'Sénégal' },
      },
      {
        id: 'mp-2',
        userId: 'u-2',
        fonction: 'Lead Dev',
        organisation: 'TechCo',
        anneesExperience: 5,
        expertises: ['Développement Web'],
        secteurs: ['Numérique & Tech'],
        langues: ['Wolof'],
        statutValidation: AccountStatus.ACTIVE,
        isAvailable: true,
        user: { id: 'u-2', nom: 'Fall', prenom: 'Moussa', pays: 'Sénégal' },
      },
    ]);

    const res = await service.findMentors({
      expertise: 'finance',
      secteur: 'banque',
      langue: 'fr',
      page: 1,
      limit: 10,
    });

    expect(res.meta.total).toBe(1);
    expect(res.data).toHaveLength(1);
    expect(res.data[0].id).toBe('mp-1');
  });

  it('uses direct Prisma pagination when no array filter is specified', async () => {
    mockPrisma.mentorProfile.count.mockResolvedValue(1);
    mockPrisma.mentorProfile.findMany.mockResolvedValue([{ id: 'mp-1' }]);

    const res = await service.findMentors({ page: 1, limit: 10 });

    expect(mockPrisma.mentorProfile.count).toHaveBeenCalledOnce();
    expect(res.meta.total).toBe(1);
    expect(res.data).toHaveLength(1);
  });

  it('includes LES_DEUX mentors when filtering INDIVIDUEL and uploads/replaces CV PDF (F03/F06)', async () => {
    mockPrisma.mentorProfile.count.mockResolvedValue(1);
    mockPrisma.mentorProfile.findMany.mockResolvedValue([{ id: 'mp-both' }]);

    await service.findMentors({
      typesMentoring: MentorshipType.INDIVIDUEL,
      page: 1,
      limit: 10,
    });

    const whereArg = mockPrisma.mentorProfile.count.mock.calls[0][0].where;
    expect(whereArg.typesMentoring).toEqual({
      in: [MentorshipType.INDIVIDUEL, MentorshipType.LES_DEUX],
    });

    mockPrisma.mentorProfile.findUnique.mockResolvedValue({
      id: 'mp-1',
      userId: 'u-1',
      cvUrl: 'cvs/u-1/old.pdf',
    });
    mockSupabase.uploadValidatedPrivatePdf.mockResolvedValue('cvs/u-1/new.pdf');
    mockPrisma.mentorProfile.update.mockResolvedValue({
      id: 'mp-1',
      cvUrl: 'cvs/u-1/new.pdf',
    });
    mockSupabase.createSignedUrl.mockResolvedValue('https://signed.example.com/cv');

    const uploaded = await service.uploadMyCv('u-1', 'JVBERi0xLjQK');
    expect(uploaded.cvUrl).toBe('cvs/u-1/new.pdf');
    expect(uploaded.signedCvUrl).toBe('https://signed.example.com/cv');
    expect(mockSupabase.removeOwnedPrivateDocumentBestEffort).toHaveBeenCalledWith(
      'cvs/u-1/old.pdf',
      'cvs/u-1',
    );
  });
});
