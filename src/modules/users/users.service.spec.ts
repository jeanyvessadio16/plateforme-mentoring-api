import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UsersService } from './users.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import {
  AccountStatus,
  MilieuResidence,
  PublicProfileField,
  Sexe,
  UserRole,
} from '../../generated/prisma/client.js';
import { DEFAULT_PUBLIC_PROFILE_FIELDS } from './constants/profile-privacy.constants.js';
import { UpdateProfilePrivacyDto } from './dto/update-profile-privacy.dto.js';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto.js';

describe('UsersService', () => {
  let service: UsersService;

  const mockPrisma = {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    userProfile: {
      upsert: vi.fn(),
      update: vi.fn(),
    },
    mentorProfile: {
      update: vi.fn(),
    },
    report: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };

  const mockAdminDeleteUser = vi.fn().mockResolvedValue({ error: null });

  const mockSupabaseService = {
    getSupabaseUrl: vi.fn().mockReturnValue('https://example.supabase.co'),
    getAdminClient: vi.fn(() => ({
      auth: {
        admin: {
          deleteUser: mockAdminDeleteUser,
        },
      },
    })),
    uploadFile: vi.fn(),
    removeFile: vi.fn().mockResolvedValue(undefined),
    listFolderPaths: vi.fn().mockResolvedValue([]),
    removeFilesBestEffort: vi.fn().mockResolvedValue(0),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockSupabaseService.getSupabaseUrl.mockReturnValue('https://example.supabase.co');
    mockSupabaseService.removeFile.mockResolvedValue(undefined);
    mockSupabaseService.listFolderPaths.mockResolvedValue([]);
    mockSupabaseService.removeFilesBestEffort.mockResolvedValue(0);
    mockAdminDeleteUser.mockResolvedValue({ error: null });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SupabaseService, useValue: mockSupabaseService },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('rejects unsupported image bytes during uploadAvatar', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      profile: null,
      mentorProfile: null,
    });

    const invalidBase64 = Buffer.from('not-an-image').toString('base64');
    await expect(service.uploadAvatar('u1', invalidBase64)).rejects.toThrow(
      BadRequestException,
    );
    expect(mockSupabaseService.uploadFile).not.toHaveBeenCalled();
  });

  it('uploads PNG avatar, updates UserProfile + MentorProfile and cleans old avatar', async () => {
    const oldUrl =
      'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u1/old.png';
    const newUrl =
      'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u1/avatar-123.png';

    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      profile: { photoUrl: oldUrl },
      mentorProfile: { id: 'mp1' },
    });
    mockSupabaseService.uploadFile.mockResolvedValue(newUrl);
    mockPrisma.userProfile.upsert.mockResolvedValue({});
    mockPrisma.mentorProfile.update.mockResolvedValue({});

    const pngHeader = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
    ]);
    const res = await service.uploadAvatar(
      'u1',
      `data:image/png;base64,${pngHeader.toString('base64')}`,
    );

    expect(res.photoUrl).toBe(newUrl);
    expect(mockPrisma.userProfile.upsert).toHaveBeenCalled();
    expect(mockPrisma.mentorProfile.update).toHaveBeenCalled();
    expect(mockSupabaseService.removeFile).toHaveBeenCalledWith(
      'plateforme-images',
      'avatars/u1/old.png',
    );
  });

  it('throws NotFoundException when deleting avatar for unknown user', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    await expect(service.deleteAvatar('unknown')).rejects.toThrow(NotFoundException);
  });

  it('purges avatar, CV, message attachments, hosted resources, Auth user and DB records on deleteAccount', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      supabaseUid: 'sub-u1',
      profile: {
        photoUrl:
          'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u1/avatar-1.png',
      },
      mentorProfile: {
        id: 'mp-u1',
        photoUrl:
          'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u1/avatar-1.png',
        cvUrl: 'cvs/u1/cv-mentor.pdf',
      },
      conversations1: [
        {
          id: 'conv-1',
          messages: [
            {
              attachments: [
                {
                  fileUrl:
                    'https://example.supabase.co/storage/v1/object/sign/mentor-documents/messages/conv-1/doc-1.pdf?token=abc',
                },
              ],
            },
          ],
        },
      ],
      conversations2: [],
      messagesSent: [],
      programsAsMentor: [
        {
          resources: [
            {
              url: 'https://example.supabase.co/storage/v1/object/public/mentor-documents/resources/prog-1/guide.pdf',
            },
            {
              url: 'https://youtube.com/watch?v=external-link',
            },
          ],
        },
      ],
      programsAsMentee: [],
    });
    mockPrisma.user.delete.mockResolvedValue({ id: 'u1' });
    mockSupabaseService.listFolderPaths.mockImplementation(
      async (bucket: string, prefix: string) => {
        if (bucket === 'mentor-documents' && prefix === 'cvs/u1') {
          return ['cvs/u1/cv-mentor.pdf', 'cvs/u1/cv-old-draft.pdf'];
        }
        return [];
      },
    );

    const result = await service.deleteAccount('u1');

    expect(mockAdminDeleteUser).toHaveBeenCalledWith('sub-u1');
    expect(mockPrisma.report.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [{ reportedUserId: 'u1' }, { targetId: { in: ['u1', 'mp-u1'] } }],
      },
    });
    expect(mockPrisma.user.delete).toHaveBeenCalledWith({ where: { id: 'u1' } });
    expect(mockSupabaseService.removeFilesBestEffort).toHaveBeenCalledWith(
      'plateforme-images',
      ['avatars/u1/avatar-1.png'],
    );
    expect(mockSupabaseService.removeFilesBestEffort).toHaveBeenCalledWith(
      'mentor-documents',
      expect.arrayContaining([
        'cvs/u1/cv-mentor.pdf',
        'cvs/u1/cv-old-draft.pdf',
        'messages/conv-1/doc-1.pdf',
        'resources/prog-1/guide.pdf',
      ]),
    );
    expect(result.message).toContain('documents associés supprimés');
  });

  describe('F02 — Choix granulaire des informations publiques du profil', () => {
    const sampleUser = {
      id: 'u-privacy-1',
      supabaseUid: 'sub-privacy-1',
      email: 'aminata.diop@example.com',
      telephone: '+221771234567',
      nom: 'Diop',
      prenom: 'Aminata',
      age: 26,
      sexe: Sexe.FEMME,
      milieuResidence: MilieuResidence.URBAIN,
      situationHandicap: true,
      pays: 'Sénégal',
      role: UserRole.MENTOR,
      statutCompte: AccountStatus.ACTIVE,
      consentCgu: true,
      consentData: true,
      createdAt: new Date('2026-01-15T10:00:00.000Z'),
      updatedAt: new Date('2026-02-01T10:00:00.000Z'),
      profile: {
        id: 'prof-1',
        userId: 'u-privacy-1',
        photoUrl: 'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u-privacy-1/pic.png',
        ville: 'Dakar',
        localisation: 'Plateau, Rue Carnot',
        niveauEtude: 'Master 2 Data Science',
        secteurActivite: 'Numérique & IA',
        anneesExperience: 5,
        competences: ['Python', 'Machine Learning'],
        centresInteret: ['EdTech', 'Leadership féminin'],
        objectifs: ['Accompagner des jeunes diplômées'],
        langues: ['Français', 'Wolof', 'Anglais'],
        disponibilite: 'Samedis matin (2h/semaine)',
        isPublic: true,
        publicFields: [...DEFAULT_PUBLIC_PROFILE_FIELDS],
      },
      mentorProfile: {
        id: 'mp-privacy-1',
        userId: 'u-privacy-1',
        fonction: 'Lead Data Scientist',
        organisation: 'Dakar Tech Lab',
        anneesExperience: 5,
        expertises: ['Python', 'IA générative'],
        secteurs: ['Numérique & IA'],
        langues: ['Français', 'Anglais'],
        disponibilites: '2 créneaux / semaine',
        biographie: 'Ingénieure passionnée par la transmission.',
        photoUrl: 'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/u-privacy-1/pic.png',
        cvUrl: 'cvs/u-privacy-1/cv.pdf',
        linkedinUrl: 'https://linkedin.com/in/aminata-diop',
        references: 'Référence confidentielle interne',
        statutValidation: AccountStatus.ACTIVE,
        isAvailable: true,
        verifiedBy: 'admin-1',
      },
    };

    it('returns default privacy settings with anonymized last name, hidden precise location, and zero sensitive data leak', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);

      const pub = await service.getPublicProfile('u-privacy-1');

      expect(pub.id).toBe('u-privacy-1');
      expect(pub.prenom).toBe('Aminata');
      // Par défaut, NOM_COMPLET et LOCALISATION ne sont pas activés
      expect(pub.nom).toBe('D.');
      expect(pub.localisation).toBeNull();
      expect(pub.profile.localisation).toBeNull();

      // Champs F02 publics par défaut exposés à plat ET sous `profile`
      expect(pub.pays).toBe('Sénégal');
      expect(pub.ville).toBe('Dakar');
      expect(pub.profile.ville).toBe('Dakar');
      expect(pub.niveauEtude).toBe('Master 2 Data Science');
      expect(pub.anneesExperience).toBe(5);
      expect(pub.competences).toEqual(['Python', 'Machine Learning']);
      expect(pub.objectifs).toEqual(['Accompagner des jeunes diplômées']);
      expect(pub.disponibilite).toBe('Samedis matin (2h/semaine)');

      // Profil mentor actif exposé sans CV ni références ni verifiedBy
      expect(pub.mentorProfile).not.toBeNull();
      expect(pub.mentorProfile?.fonction).toBe('Lead Data Scientist');
      expect('cvUrl' in (pub.mentorProfile ?? {})).toBe(false);
      expect('references' in (pub.mentorProfile ?? {})).toBe(false);
      expect('verifiedBy' in (pub.mentorProfile ?? {})).toBe(false);

      // Aucune donnée personnelle sensible ne doit jamais apparaître dans la réponse
      const rawJson = JSON.stringify(pub);
      expect(rawJson).not.toContain('aminata.diop@example.com');
      expect(rawJson).not.toContain('+221771234567');
      expect(rawJson).not.toContain('cvs/u-privacy-1/cv.pdf');
      expect(rawJson).not.toContain('Référence confidentielle interne');
      expect('email' in pub).toBe(false);
      expect('telephone' in pub).toBe(false);
      expect('age' in pub).toBe(false);
      expect('sexe' in pub).toBe(false);
      expect('milieuResidence' in pub).toBe(false);
      expect('situationHandicap' in pub).toBe(false);
      expect('supabaseUid' in pub).toBe(false);
    });

    it('strictly filters public profile according to user-chosen publicFields (including mentorProfile fields)', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        ...sampleUser,
        profile: {
          ...sampleUser.profile,
          publicFields: [
            PublicProfileField.NOM_COMPLET,
            PublicProfileField.LOCALISATION,
            PublicProfileField.COMPETENCES,
          ],
        },
      });

      const pub = await service.getPublicProfile('u-privacy-1');

      // Champs explicitement choisis par l'utilisateur
      expect(pub.nom).toBe('Diop');
      expect(pub.localisation).toBe('Plateau, Rue Carnot');
      expect(pub.profile.localisation).toBe('Plateau, Rue Carnot');
      expect(pub.competences).toEqual(['Python', 'Machine Learning']);
      expect(pub.mentorProfile?.expertises).toEqual(['Python', 'IA générative']);

      // Champs décochés par l'utilisateur => masqués partout (racine, profile et mentorProfile)
      expect(pub.pays).toBeNull();
      expect(pub.photoUrl).toBeNull();
      expect(pub.profile.photoUrl).toBeNull();
      expect(pub.mentorProfile?.photoUrl).toBeNull();
      expect(pub.ville).toBeNull();
      expect(pub.niveauEtude).toBeNull();
      expect(pub.secteurActivite).toBeNull();
      expect(pub.mentorProfile?.secteurs).toEqual([]);
      expect(pub.anneesExperience).toBeNull();
      expect(pub.mentorProfile?.anneesExperience).toBeNull();
      expect(pub.centresInteret).toEqual([]);
      expect(pub.objectifs).toEqual([]);
      expect(pub.langues).toEqual([]);
      expect(pub.mentorProfile?.langues).toEqual([]);
      expect(pub.disponibilite).toBeNull();
      expect(pub.mentorProfile?.disponibilites).toBeNull();
    });

    it('honors an intentionally empty publicFields array ([]) without falling back to defaults', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        ...sampleUser,
        role: UserRole.BENEFICIAIRE,
        mentorProfile: null,
        profile: {
          ...sampleUser.profile,
          publicFields: [],
        },
      });

      const pub = await service.getPublicProfile('u-privacy-1');

      expect(pub.prenom).toBe('Aminata');
      expect(pub.nom).toBe('D.');
      expect(pub.publicFields).toEqual([]);
      expect(pub.pays).toBeNull();
      expect(pub.photoUrl).toBeNull();
      expect(pub.ville).toBeNull();
      expect(pub.competences).toEqual([]);
      expect(pub.langues).toEqual([]);
      expect(pub.mentorProfile).toBeNull();
    });

    it('throws ForbiddenException (403) when isPublic is false', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        ...sampleUser,
        profile: {
          ...sampleUser.profile,
          isPublic: false,
        },
      });

      await expect(service.getPublicProfile('u-privacy-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('deduplicates and persists publicFields via updatePrivacySettings and rejects empty payloads', async () => {
      await expect(
        service.updatePrivacySettings('u-privacy-1', {}),
      ).rejects.toThrow(BadRequestException);

      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u-privacy-1' });
      mockPrisma.userProfile.upsert.mockImplementation(async ({ update }) => ({
        isPublic: update.isPublic ?? true,
        publicFields: update.publicFields,
      }));

      const res = await service.updatePrivacySettings('u-privacy-1', {
        isPublic: true,
        publicFields: [
          PublicProfileField.LANGUES,
          PublicProfileField.PHOTO,
          PublicProfileField.LANGUES,
        ],
      });

      expect(res.publicFields).toEqual([
        PublicProfileField.PHOTO,
        PublicProfileField.LANGUES,
      ]);
      expect(res.availableFields).toHaveLength(13);
      expect(res.alwaysPrivateFields).toContain('situationHandicap');
      expect(res.alwaysPrivateFields).toContain('email');
    });

    it('validates DTOs: accepts valid PublicProfileField enums and rejects sensitive/unknown fields', () => {
      const validDto = plainToInstance(
        UpdateProfilePrivacyDto,
        {
          isPublic: 'true',
          publicFields: [PublicProfileField.PHOTO, PublicProfileField.COMPETENCES],
        },
        { enableImplicitConversion: false },
      );
      expect(validateSync(validDto)).toHaveLength(0);
      expect(validDto.isPublic).toBe(true);

      const invalidDto = plainToInstance(
        UpdateProfilePrivacyDto,
        {
          publicFields: ['PHOTO', 'EMAIL', 'SITUATION_HANDICAP'],
        },
        { enableImplicitConversion: false },
      );
      const errors = validateSync(invalidDto);
      expect(errors.length).toBeGreaterThan(0);

      const invalidProfileDto = plainToInstance(
        UpdateUserProfileDto,
        {
          publicFields: ['TELEPHONE'],
        },
        { enableImplicitConversion: false },
      );
      expect(validateSync(invalidProfileDto).length).toBeGreaterThan(0);
    });
  });
});
