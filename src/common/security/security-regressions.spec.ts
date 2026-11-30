import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
} from './token-cipher.js';
import {
  isAccessTokenRevoked,
  resetRevocationStoreForTests,
  revokeAccessToken,
  revokeAllUserTokensNow,
} from './token-revocation.js';
import { RegisterDto } from '../../modules/auth/dto/register.dto.js';
import { ListNotificationsDto } from '../../modules/notifications/dto/list-notifications.dto.js';
import { UpdateSessionVisualDto } from '../../modules/sessions/dto/update-session-visual.dto.js';
import { AdminService } from '../../modules/admin/admin.service.js';
import { UsersService } from '../../modules/users/users.service.js';
import { AccountStatus, UserRole } from '../../generated/prisma/client.js';

describe('Security Regressions (P0 & P1)', () => {
  beforeEach(() => {
    resetRevocationStoreForTests();
  });

  it('correctly parses boolean strings ("false" -> false, "true" -> true) without implicit conversion corruption', () => {
    const queryDto = plainToInstance(
      ListNotificationsDto,
      { unreadOnly: 'false', page: '2', limit: '15' },
      { enableImplicitConversion: false },
    );
    expect(validateSync(queryDto)).toHaveLength(0);
    expect(queryDto.unreadOnly).toBe(false);
    expect(queryDto.page).toBe(2);
    expect(queryDto.limit).toBe(15);

    const registerFalseConsent = plainToInstance(
      RegisterDto,
      {
        email: 'user@example.com',
        password: 'Password123!',
        nom: 'Diop',
        prenom: 'Fatou',
        pays: 'Sénégal',
        role: UserRole.BENEFICIAIRE,
        consentCgu: 'false',
        consentData: 'true',
      },
      { enableImplicitConversion: false },
    );
    expect(validateSync(registerFalseConsent)).toHaveLength(0);
    expect(registerFalseConsent.consentCgu).toBe(false);
    expect(registerFalseConsent.consentData).toBe(true);
  });

  it('rejects non-string objects on nullable @ValidateIf URL fields instead of crashing with 500', () => {
    const malformed = plainToInstance(
      UpdateSessionVisualDto,
      { imageUrl: { malicious: true } },
      { enableImplicitConversion: false },
    );
    const errors = validateSync(malformed, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.length).toBeGreaterThan(0);

    const validClear = plainToInstance(
      UpdateSessionVisualDto,
      { imageUrl: null },
      { enableImplicitConversion: false },
    );
    expect(validateSync(validClear)).toHaveLength(0);
  });

  it('encrypts OAuth tokens with AES-256-GCM and supports legacy plaintext fallback', () => {
    const key = 'test-32-byte-secret-material-for-aes-gcm';
    const rawToken = 'ya29.a0AfH6SMB_secret_google_token';

    const encrypted = encryptOAuthSecret(rawToken, key);
    expect(encrypted).toBeTruthy();
    expect(encrypted!.startsWith('enc:v1:')).toBe(true);
    expect(encrypted).not.toContain(rawToken);

    expect(decryptOAuthSecret(encrypted, key)).toBe(rawToken);
    expect(decryptOAuthSecret('legacy-plaintext-token', key)).toBe(
      'legacy-plaintext-token',
    );
    expect(() => decryptOAuthSecret(encrypted, 'wrong-key')).toThrow();
  });

  it('immediately marks logged-out JWTs and deleted/suspended user UIDs as revoked', () => {
    expect(isAccessTokenRevoked('jwt-1', 'uid-1', 1000)).toBe(false);

    revokeAccessToken('jwt-1');
    expect(isAccessTokenRevoked('jwt-1', 'uid-1', 1000)).toBe(true);
    expect(isAccessTokenRevoked('jwt-2', 'uid-1', 1000)).toBe(false);

    const nowSec = Math.floor(Date.now() / 1000);
    revokeAllUserTokensNow('uid-1');
    expect(isAccessTokenRevoked('jwt-2', 'uid-1', nowSec)).toBe(true);
  });

  it('blocks privilege escalation via user_metadata.role = ADMIN in AdminService.syncAuthUsers', async () => {
    const createdUsers: any[] = [];
    const mockPrisma: any = {
      user: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: any) => {
          createdUsers.push(data);
          return data;
        }),
      },
    };
    const mockSupabase: any = {
      getAdminClient: () => ({
        auth: {
          admin: {
            listUsers: vi.fn().mockResolvedValue({
              data: {
                users: [
                  {
                    id: 'uid-attacker',
                    email: 'attacker@example.com',
                    app_metadata: {},
                    user_metadata: { role: 'ADMIN', nom: 'Attacker', prenom: 'Evil' },
                  },
                  {
                    id: 'uid-real-admin',
                    email: 'admin@acceent.sn',
                    app_metadata: { role: 'ADMIN' },
                    user_metadata: { nom: 'Admin', prenom: 'Legit' },
                  },
                ],
              },
              error: null,
            }),
          },
        },
      }),
    };

    const adminService = new AdminService(
      mockPrisma,
      mockSupabase,
      { emit: vi.fn() } as unknown as EventEmitter2,
      {} as UsersService,
    );

    await adminService.syncAuthUsers();

    expect(createdUsers).toHaveLength(2);
    // Attacker trying user_metadata.role = 'ADMIN' is downgraded to BENEFICIAIRE
    expect(createdUsers[0].email).toBe('attacker@example.com');
    expect(createdUsers[0].role).toBe(UserRole.BENEFICIAIRE);

    // Legitimate admin carrying app_metadata.role = 'ADMIN' is honored
    expect(createdUsers[1].email).toBe('admin@acceent.sn');
    expect(createdUsers[1].role).toBe(UserRole.ADMIN);
    expect(createdUsers[1].statutCompte).toBe(AccountStatus.ACTIVE);
  });

  it('prevents cross-user file deletion in Supabase Storage during UsersService.deleteAccount', async () => {
    const removedCalls: Array<{ bucket: string; paths: string[] }> = [];
    const mockPrisma: any = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'attacker-id',
          supabaseUid: 'sub-attacker',
          profile: {
            photoUrl:
              'https://example.supabase.co/storage/v1/object/public/plateforme-images/avatars/victim-id/avatar.png',
          },
          mentorProfile: {
            id: 'mp-attacker',
            photoUrl:
              'https://example.supabase.co/storage/v1/object/public/plateforme-images/masterclasses/expert-id/cover.png',
            cvUrl: 'cvs/victim-id/private-cv.pdf',
          },
          conversations1: [],
          conversations2: [],
          messagesSent: [],
          programsAsMentor: [],
          programsAsMentee: [
            {
              resources: [
                {
                  url: 'https://example.supabase.co/storage/v1/object/public/mentor-documents/resources/prog-shared/shared.pdf',
                },
              ],
            },
          ],
          sessionsAsMentor: [],
          sessionsAsMentee: [
            {
              imageUrl:
                'https://example.supabase.co/storage/v1/object/public/plateforme-images/sessions/mentor-id/visual.png',
            },
          ],
          masterclassesCreated: [],
          googleCalendarAccount: null,
        }),
        delete: vi.fn().mockResolvedValue({}),
      },
      report: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    const mockSupabase: any = {
      getSupabaseUrl: () => 'https://example.supabase.co',
      getAdminClient: () => ({
        auth: {
          admin: {
            deleteUser: vi.fn().mockResolvedValue({ error: null }),
          },
        },
      }),
      listFolderPaths: vi.fn().mockResolvedValue([]),
      removeFilesBestEffort: vi.fn(async (bucket: string, paths: string[]) => {
        removedCalls.push({ bucket, paths });
        return paths.length;
      }),
    };

    const usersService = new UsersService(mockPrisma, mockSupabase);
    await usersService.deleteAccount('attacker-id');

    // None of victim-id, expert-id, mentor-id, or shared mentee resources may be deleted!
    expect(removedCalls).toHaveLength(0);
  });
});
