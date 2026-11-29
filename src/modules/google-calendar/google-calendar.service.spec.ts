import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { GoogleCalendarService } from './google-calendar.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';

describe('GoogleCalendarService', () => {
  let service: GoogleCalendarService;

  const mockPrisma = {
    googleCalendarAccount: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    mentorshipSession: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
  };

  const mockConfig = {
    get: vi.fn((key: string) => {
      const map: Record<string, string> = {
        GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
        GOOGLE_CLIENT_SECRET: 'test-client-secret',
        GOOGLE_REDIRECT_URI: 'http://localhost:3000/api/calendar/callback',
        FRONTEND_URL: 'https://acceent-mentoring.vercel.app',
        SUPABASE_SECRET_KEY: 'super-secret-signing-key-for-tests',
      };
      return map[key];
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoogleCalendarService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<GoogleCalendarService>(GoogleCalendarService);
  });

  it('generates an offline consent Google OAuth URL for whitelisted redirect URIs', async () => {
    const res = await service.generateAuthUrl('user-1', {
      returnTo: '/mentor/calendar',
      redirectUri: 'https://acceent-mentoring.vercel.app/calendar/callback',
    });

    expect(res.redirectUri).toBe(
      'https://acceent-mentoring.vercel.app/calendar/callback',
    );
    expect(res.authUrl).toContain('accounts.google.com');
    expect(res.authUrl).toContain('access_type=offline');
    expect(res.authUrl).toContain('calendar.events');
  });

  it('rejects unwhitelisted external redirectUri to prevent OAuth token redirection', async () => {
    await expect(
      service.generateAuthUrl('user-1', {
        redirectUri: 'https://evil.example.com/callback',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('blocks state token replay by a different authenticated user (CSRF protection)', async () => {
    const generated = await service.generateAuthUrl('user-owner', {
      returnTo: '/mentor/calendar',
    });
    const parsedUrl = new URL(generated.authUrl);
    const state = parsedUrl.searchParams.get('state')!;

    await expect(
      service.exchangeCodeForTokens('user-attacker', {
        code: 'fake-code',
        state,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns graceful unsynced result when neither participant connected Google Calendar', async () => {
    mockPrisma.googleCalendarAccount.findUnique.mockResolvedValue(null);

    const res = await service.syncSessionCreation({
      sessionId: 'sess-1',
      mentorId: 'mentor-1',
      menteeId: 'mentee-1',
      titre: 'Session Architecture',
      dateDebut: new Date('2026-12-05T10:00:00.000Z'),
      dateFin: new Date('2026-12-05T11:00:00.000Z'),
      mentorName: 'Fatou Ndiaye',
      menteeName: 'Moussa Diop',
    });

    expect(res).toEqual({ synced: false });
  });

  it('marks account as scopeMissing and disconnected when calendar.events permission was not checked', async () => {
    mockPrisma.googleCalendarAccount.findUnique.mockResolvedValue({
      googleEmail: 'incomplete@gmail.com',
      scope: 'https://www.googleapis.com/auth/userinfo.email openid',
      calendarId: 'primary',
      isSyncActive: true,
      createdAt: new Date('2026-11-29T07:45:00.000Z'),
      updatedAt: new Date('2026-11-29T07:45:00.000Z'),
    });

    const status = await service.getConnectionStatus('user-incomplete');
    expect(status.connected).toBe(false);
    expect(status.scopeMissing).toBe(true);
    expect(status.googleEmail).toBe('incomplete@gmail.com');
  });
});
