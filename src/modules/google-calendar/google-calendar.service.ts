import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  auth as googleAuth,
  calendar as googleCalendar,
} from 'googleapis/build/src/apis/calendar/index.js';
import { oauth2 as googleOauth2 } from 'googleapis/build/src/apis/oauth2/index.js';
import { SignJWT, jwtVerify } from 'jose';
import { PrismaService } from '../../core/database/prisma.service.js';
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
} from '../../common/security/token-cipher.js';
import { SessionStatus } from '../../generated/prisma/client.js';
import type { GoogleAuthUrlQueryDto } from './dto/google-auth-url-query.dto.js';
import type { ExchangeGoogleCodeDto } from './dto/exchange-google-code.dto.js';

interface CredentialsJsonSection {
  client_id?: string;
  client_secret?: string;
  redirect_uris?: string[];
}

interface CredentialsJsonFile {
  web?: CredentialsJsonSection;
  installed?: CredentialsJsonSection;
}

interface ResolvedGoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  allowedRedirectUris: string[];
  defaultRedirectUri: string;
}

interface VerifiedOAuthState {
  userId: string;
  returnTo: string;
  redirectUri: string;
}

export interface SyncSessionCreationParams {
  sessionId: string;
  mentorId: string;
  menteeId: string;
  titre: string;
  notes?: string | null;
  dateDebut: Date;
  dateFin: Date;
  existingMeetingUrl?: string | null;
  mentorEmail?: string | null;
  mentorName: string;
  menteeEmail?: string | null;
  menteeName: string;
  preferredOwnerUserId?: string;
}

export interface SyncSessionResult {
  synced: boolean;
  googleEventId?: string | null;
  googleEventHtmlLink?: string | null;
  googleCalendarOwnerId?: string | null;
  meetingUrl?: string | null;
}

const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
];

const DEFAULT_TIMEZONE = 'Africa/Dakar';
const STATE_NONCE_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);
  private cachedFileCreds: CredentialsJsonSection | null | undefined = undefined;
  private readonly pendingStateNonces = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  private loadCredentialsFileSection(): CredentialsJsonSection | null {
    if (this.cachedFileCreds !== undefined) {
      return this.cachedFileCreds;
    }

    const candidates = [
      resolve(process.cwd(), 'credentials.json'),
      resolve(import.meta.dirname, '../../../../credentials.json'),
    ];

    for (const filePath of candidates) {
      if (existsSync(filePath)) {
        try {
          const parsed = JSON.parse(
            readFileSync(filePath, 'utf8'),
          ) as CredentialsJsonFile;
          this.cachedFileCreds = parsed.web ?? parsed.installed ?? null;
          return this.cachedFileCreds;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Impossible de lire credentials.json: ${msg}`);
        }
      }
    }

    this.cachedFileCreds = null;
    return null;
  }

  private resolveOAuthConfig(): ResolvedGoogleOAuthConfig | null {
    const fileCreds = this.loadCredentialsFileSection();
    const clientId =
      this.configService.get<string>('GOOGLE_CLIENT_ID')?.trim() ||
      fileCreds?.client_id?.trim() ||
      '';
    const clientSecret =
      this.configService.get<string>('GOOGLE_CLIENT_SECRET')?.trim() ||
      fileCreds?.client_secret?.trim() ||
      '';

    if (!clientId || !clientSecret) {
      return null;
    }

    const explicitRedirect = this.configService
      .get<string>('GOOGLE_REDIRECT_URI')
      ?.trim();
    const frontendUrl = (
      this.configService.get<string>('FRONTEND_URL')?.trim() ||
      'https://acceent-mentoring.vercel.app'
    ).replace(/\/+$/, '');

    const allowSet = new Set<string>();
    if (explicitRedirect) {
      allowSet.add(explicitRedirect);
    }
    for (const uri of fileCreds?.redirect_uris ?? []) {
      if (uri?.trim()) {
        allowSet.add(uri.trim());
      }
    }
    allowSet.add(`${frontendUrl}/calendar/callback`);
    allowSet.add(`${frontendUrl}/api/calendar/callback`);
    allowSet.add('http://localhost:3000/api/calendar/callback');
    allowSet.add('http://localhost:3000/calendar/callback');
    allowSet.add('https://acceent-mentoring.vercel.app/calendar/callback');
    allowSet.add('https://acceent-mentoring.vercel.app/api/calendar/callback');

    const allowedRedirectUris = Array.from(allowSet);
    const defaultRedirectUri =
      explicitRedirect ||
      fileCreds?.redirect_uris?.[0] ||
      `${frontendUrl}/calendar/callback`;

    return {
      clientId,
      clientSecret,
      allowedRedirectUris,
      defaultRedirectUri,
    };
  }

  private sanitizeReturnTo(rawReturnTo?: string): string {
    const trimmed = (rawReturnTo ?? '').trim();
    if (
      !trimmed ||
      !trimmed.startsWith('/') ||
      trimmed.startsWith('//') ||
      trimmed.includes('\\') ||
      /[\r\n\t]/.test(trimmed)
    ) {
      return '/dashboard';
    }
    return trimmed;
  }

  private getTokenEncryptionMaterial(clientSecret: string): string {
    return (
      this.configService.get<string>('GOOGLE_TOKEN_ENCRYPTION_KEY')?.trim() ||
      this.configService.get<string>('GOOGLE_STATE_SECRET')?.trim() ||
      this.configService.get<string>('SUPABASE_SECRET_KEY')?.trim() ||
      clientSecret
    );
  }

  private pruneExpiredNonces(now = Date.now()): void {
    if (this.pendingStateNonces.size < 2000) {
      return;
    }
    for (const [nonce, expiresAt] of this.pendingStateNonces) {
      if (expiresAt <= now) {
        this.pendingStateNonces.delete(nonce);
      }
    }
  }

  private hasCalendarWriteScope(scope?: string | null): boolean {
    if (!scope) {
      return false;
    }
    const granted = scope
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean);
    return (
      granted.includes('https://www.googleapis.com/auth/calendar.events') ||
      granted.includes('https://www.googleapis.com/auth/calendar')
    );
  }

  private getStateSigningSecret(clientSecret: string): Uint8Array {
    const raw =
      this.configService.get<string>('GOOGLE_STATE_SECRET')?.trim() ||
      this.configService.get<string>('SUPABASE_SECRET_KEY')?.trim() ||
      clientSecret;
    return new TextEncoder().encode(raw);
  }

  private async signOAuthState(
    payload: VerifiedOAuthState,
    clientSecret: string,
  ): Promise<string> {
    const nonce = randomUUID();
    const now = Date.now();
    this.pruneExpiredNonces(now);
    this.pendingStateNonces.set(nonce, now + STATE_NONCE_TTL_MS);

    return new SignJWT({
      returnTo: payload.returnTo,
      redirectUri: payload.redirectUri,
      purpose: 'google_calendar_oauth',
      nonce,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(payload.userId)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(this.getStateSigningSecret(clientSecret));
  }

  private async verifyOAuthState(
    token: string,
    expectedUserId: string,
    clientSecret: string,
  ): Promise<VerifiedOAuthState> {
    try {
      const { payload } = await jwtVerify(
        token,
        this.getStateSigningSecret(clientSecret),
      );

      if (payload.purpose !== 'google_calendar_oauth' || !payload.sub) {
        throw new BadRequestException('État OAuth Google invalide.');
      }

      if (payload.sub !== expectedUserId) {
        throw new ForbiddenException(
          'Ce jeton d’autorisation Google Agenda appartient à une autre session utilisateur.',
        );
      }

      const nonce = typeof payload.nonce === 'string' ? payload.nonce : '';
      if (!nonce) {
        throw new BadRequestException('Nonce OAuth manquant dans state.');
      }
      const nonceExp = this.pendingStateNonces.get(nonce);
      if (nonceExp === undefined || nonceExp <= Date.now()) {
        this.pendingStateNonces.delete(nonce);
        throw new BadRequestException(
          'Ce jeton d’autorisation Google Agenda a déjà été utilisé ou a expiré.',
        );
      }
      // Consommation à usage unique (anti-rejeu)
      this.pendingStateNonces.delete(nonce);

      const redirectUri =
        typeof payload.redirectUri === 'string' ? payload.redirectUri : '';
      const returnTo = this.sanitizeReturnTo(
        typeof payload.returnTo === 'string' ? payload.returnTo : undefined,
      );

      if (!redirectUri) {
        throw new BadRequestException('URI de redirection OAuth manquante dans state.');
      }

      return {
        userId: payload.sub,
        returnTo,
        redirectUri,
      };
    } catch (err) {
      if (err instanceof ForbiddenException || err instanceof BadRequestException) {
        throw err;
      }
      throw new BadRequestException(
        'La demande de connexion Google Agenda a expiré ou est invalide. Veuillez réessayer.',
      );
    }
  }

  async getConnectionStatus(userId: string) {
    const config = this.resolveOAuthConfig();
    const account = await this.prisma.googleCalendarAccount.findUnique({
      where: { userId },
      select: {
        googleEmail: true,
        scope: true,
        calendarId: true,
        isSyncActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const scopeGranted = account ? this.hasCalendarWriteScope(account.scope) : false;

    return {
      configured: Boolean(config),
      connected: Boolean(account && account.isSyncActive && scopeGranted),
      scopeMissing: Boolean(account && !scopeGranted),
      googleEmail: account?.googleEmail ?? null,
      calendarId: account?.calendarId ?? 'primary',
      connectedAt: account?.createdAt ?? null,
      updatedAt: account?.updatedAt ?? null,
    };
  }

  async generateAuthUrl(userId: string, query: GoogleAuthUrlQueryDto) {
    const config = this.resolveOAuthConfig();
    if (!config) {
      throw new ServiceUnavailableException(
        'L’intégration Google Agenda n’est pas encore configurée sur le serveur (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
      );
    }

    let redirectUri = config.defaultRedirectUri;
    if (query.redirectUri?.trim()) {
      const candidate = query.redirectUri.trim();
      if (!config.allowedRedirectUris.includes(candidate)) {
        throw new BadRequestException(
          `L’URI de callback "${candidate}" n’est pas autorisée pour Google OAuth.`,
        );
      }
      redirectUri = candidate;
    }

    const returnTo = this.sanitizeReturnTo(query.returnTo);
    const state = await this.signOAuthState(
      { userId, returnTo, redirectUri },
      config.clientSecret,
    );

    const oauth2Client = new googleAuth.OAuth2(
      config.clientId,
      config.clientSecret,
      redirectUri,
    );

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: true,
      scope: GOOGLE_CALENDAR_SCOPES,
      state,
    });

    return {
      authUrl,
      redirectUri,
    };
  }

  async exchangeCodeForTokens(userId: string, dto: ExchangeGoogleCodeDto) {
    const config = this.resolveOAuthConfig();
    if (!config) {
      throw new ServiceUnavailableException(
        'L’intégration Google Agenda n’est pas configurée sur le serveur.',
      );
    }

    const verifiedState = await this.verifyOAuthState(
      dto.state,
      userId,
      config.clientSecret,
    );

    if (!config.allowedRedirectUris.includes(verifiedState.redirectUri)) {
      throw new BadRequestException('URI de redirection OAuth non autorisée.');
    }

    const oauth2Client = new googleAuth.OAuth2(
      config.clientId,
      config.clientSecret,
      verifiedState.redirectUri,
    );

    let tokens: {
      access_token?: string | null;
      refresh_token?: string | null;
      scope?: string;
      token_type?: string | null;
      expiry_date?: number | null;
    };
    try {
      const tokenResponse = await oauth2Client.getToken(dto.code);
      tokens = tokenResponse.tokens;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Échec échange code OAuth Google (${userId}): ${msg}`);
      throw new BadRequestException(
        'Impossible de valider le code d’autorisation Google Agenda. Veuillez recommencer.',
      );
    }

    if (!tokens.access_token) {
      throw new BadRequestException(
        'Google n’a renvoyé aucun jeton d’accès valide.',
      );
    }

    if (!this.hasCalendarWriteScope(tokens.scope)) {
      try {
        await oauth2Client.revokeToken(tokens.access_token);
      } catch {
        // Révocation best-effort
      }
      throw new BadRequestException(
        'CALENDAR_SCOPE_MISSING: Veuillez cocher la case d’autorisation Google Agenda sur l’écran Google avant de continuer.',
      );
    }

    oauth2Client.setCredentials(tokens);

    let googleEmail: string | null = null;
    try {
      const oauth2Api = googleOauth2({ version: 'v2', auth: oauth2Client });
      const userInfo = await oauth2Api.userinfo.get();
      googleEmail = userInfo.data.email ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.debug(`Lecture email Google optionnelle ignorée: ${msg}`);
    }

    const existing = await this.prisma.googleCalendarAccount.findUnique({
      where: { userId },
      select: { refreshToken: true, googleEmail: true },
    });

    const keyMaterial = this.getTokenEncryptionMaterial(config.clientSecret);
    const encryptedAccessToken = encryptOAuthSecret(
      tokens.access_token,
      keyMaterial,
    )!;
    const rawRefreshToken =
      tokens.refresh_token ??
      decryptOAuthSecret(existing?.refreshToken ?? null, keyMaterial) ??
      null;
    const encryptedRefreshToken = encryptOAuthSecret(
      rawRefreshToken,
      keyMaterial,
    );

    const saved = await this.prisma.googleCalendarAccount.upsert({
      where: { userId },
      create: {
        userId,
        googleEmail,
        accessToken: encryptedAccessToken,
        refreshToken: encryptedRefreshToken,
        scope: tokens.scope ?? GOOGLE_CALENDAR_SCOPES.join(' '),
        tokenType: tokens.token_type ?? 'Bearer',
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        calendarId: 'primary',
        isSyncActive: true,
      },
      update: {
        googleEmail: googleEmail ?? existing?.googleEmail ?? null,
        accessToken: encryptedAccessToken,
        refreshToken: encryptedRefreshToken,
        scope: tokens.scope ?? GOOGLE_CALENDAR_SCOPES.join(' '),
        tokenType: tokens.token_type ?? 'Bearer',
        expiryDate: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        isSyncActive: true,
      },
      select: {
        googleEmail: true,
        calendarId: true,
        isSyncActive: true,
      },
    });

    // Synchroniser en tâche de fond les sessions à venir non encore liées
    let syncedCount = 0;
    try {
      const syncSummary = await this.syncExistingUpcomingSessions(userId);
      syncedCount = syncSummary.syncedCount;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Synchronisation initiale Google Agenda partielle pour ${userId}: ${msg}`,
      );
    }

    return {
      connected: saved.isSyncActive,
      googleEmail: saved.googleEmail,
      calendarId: saved.calendarId,
      returnTo: verifiedState.returnTo,
      syncedSessionsCount: syncedCount,
    };
  }

  async disconnect(userId: string) {
    const account = await this.prisma.googleCalendarAccount.findUnique({
      where: { userId },
    });

    if (!account) {
      return {
        connected: false,
        message: 'Aucun compte Google Agenda n’était associé.',
      };
    }

    const config = this.resolveOAuthConfig();
    if (config) {
      try {
        const keyMaterial = this.getTokenEncryptionMaterial(config.clientSecret);
        const oauth2Client = new googleAuth.OAuth2(
          config.clientId,
          config.clientSecret,
          config.defaultRedirectUri,
        );
        const tokenToRevoke =
          decryptOAuthSecret(account.refreshToken, keyMaterial) ||
          decryptOAuthSecret(account.accessToken, keyMaterial);
        if (tokenToRevoke) {
          await oauth2Client.revokeToken(tokenToRevoke);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.debug(`Révocation token Google best-effort (${userId}): ${msg}`);
      }
    }

    await this.prisma.googleCalendarAccount.delete({
      where: { userId },
    });

    return {
      connected: false,
      message: 'Compte Google Agenda déconnecté avec succès.',
    };
  }

  private async getAuthorizedCalendarClient(ownerUserId: string) {
    const config = this.resolveOAuthConfig();
    if (!config) {
      return null;
    }

    const account = await this.prisma.googleCalendarAccount.findUnique({
      where: { userId: ownerUserId },
    });

    if (
      !account ||
      !account.isSyncActive ||
      !this.hasCalendarWriteScope(account.scope)
    ) {
      return null;
    }

    const keyMaterial = this.getTokenEncryptionMaterial(config.clientSecret);
    let decryptedAccessToken: string | null = null;
    let decryptedRefreshToken: string | null = null;
    try {
      decryptedAccessToken = decryptOAuthSecret(account.accessToken, keyMaterial);
      decryptedRefreshToken = decryptOAuthSecret(
        account.refreshToken,
        keyMaterial,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Impossible de déchiffrer les jetons Google Agenda (${ownerUserId}): ${msg}`,
      );
      return null;
    }

    if (!decryptedAccessToken) {
      return null;
    }

    const oauth2Client = new googleAuth.OAuth2(
      config.clientId,
      config.clientSecret,
      config.defaultRedirectUri,
    );

    oauth2Client.setCredentials({
      access_token: decryptedAccessToken,
      refresh_token: decryptedRefreshToken ?? undefined,
      expiry_date: account.expiryDate ? account.expiryDate.getTime() : undefined,
    });

    const isExpiringSoon =
      account.expiryDate !== null &&
      account.expiryDate.getTime() <= Date.now() + 60_000;

    if (isExpiringSoon && decryptedRefreshToken) {
      try {
        const refreshed = await oauth2Client.refreshAccessToken();
        const creds = refreshed.credentials;
        if (creds.access_token) {
          await this.prisma.googleCalendarAccount.update({
            where: { userId: ownerUserId },
            data: {
              accessToken: encryptOAuthSecret(creds.access_token, keyMaterial)!,
              ...(creds.refresh_token
                ? {
                    refreshToken: encryptOAuthSecret(
                      creds.refresh_token,
                      keyMaterial,
                    ),
                  }
                : {}),
              ...(creds.expiry_date
                ? { expiryDate: new Date(creds.expiry_date) }
                : {}),
            },
          });
          oauth2Client.setCredentials(creds);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Échec rafraîchissement jeton Google Agenda (${ownerUserId}): ${msg}`,
        );
        return null;
      }
    }

    return {
      calendar: googleCalendar({ version: 'v3', auth: oauth2Client }),
      calendarId: account.calendarId || 'primary',
      ownerUserId,
    };
  }

  async syncSessionCreation(
    params: SyncSessionCreationParams,
  ): Promise<SyncSessionResult> {
    const candidateOwners = params.preferredOwnerUserId
      ? [
          params.preferredOwnerUserId,
          params.mentorId,
          params.menteeId,
        ].filter((id, index, self) => Boolean(id) && self.indexOf(id) === index)
      : [params.mentorId, params.menteeId].filter(
          (id, index, self) => Boolean(id) && self.indexOf(id) === index,
        );

    let authCtx: Awaited<ReturnType<typeof this.getAuthorizedCalendarClient>> =
      null;
    for (const candidateId of candidateOwners) {
      authCtx = await this.getAuthorizedCalendarClient(candidateId);
      if (authCtx) {
        break;
      }
    }

    if (!authCtx) {
      return { synced: false };
    }

    const attendees: Array<{ email: string; displayName?: string }> = [];
    if (params.mentorEmail) {
      attendees.push({
        email: params.mentorEmail,
        displayName: params.mentorName,
      });
    }
    if (
      params.menteeEmail &&
      params.menteeEmail.toLowerCase() !== params.mentorEmail?.toLowerCase()
    ) {
      attendees.push({
        email: params.menteeEmail,
        displayName: params.menteeName,
      });
    }

    const shouldCreateMeet = !params.existingMeetingUrl;
    const descriptionParts = [
      `Session de mentoring ACCEENT entre ${params.mentorName} et ${params.menteeName}.`,
    ];
    if (params.notes) {
      descriptionParts.push(`\nOrdre du jour / Notes :\n${params.notes}`);
    }
    if (params.existingMeetingUrl) {
      descriptionParts.push(`\nLien visioconférence : ${params.existingMeetingUrl}`);
    }

    try {
      const inserted = await authCtx.calendar.events.insert({
        calendarId: authCtx.calendarId,
        conferenceDataVersion: shouldCreateMeet ? 1 : 0,
        sendUpdates: attendees.length > 0 ? 'all' : 'none',
        requestBody: {
          summary: `[ACCEENT Mentoring] ${params.titre}`,
          description: descriptionParts.join('\n'),
          start: {
            dateTime: params.dateDebut.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          end: {
            dateTime: params.dateFin.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          attendees,
          ...(shouldCreateMeet
            ? {
                conferenceData: {
                  createRequest: {
                    requestId: `acceent-${params.sessionId}-${Date.now()}`,
                    conferenceSolutionKey: { type: 'hangoutsMeet' },
                  },
                },
              }
            : {}),
          reminders: {
            useDefault: false,
            overrides: [
              { method: 'email', minutes: 24 * 60 },
              { method: 'popup', minutes: 30 },
            ],
          },
        },
      });

      const generatedMeetUrl =
        inserted.data.hangoutLink ??
        inserted.data.conferenceData?.entryPoints?.find(
          (ep) => ep.entryPointType === 'video' && ep.uri,
        )?.uri ??
        null;

      const resolvedMeetingUrl =
        params.existingMeetingUrl || generatedMeetUrl || null;
      const googleEventId = inserted.data.id ?? null;
      const googleEventHtmlLink = inserted.data.htmlLink ?? null;

      if (googleEventId) {
        await this.prisma.mentorshipSession.update({
          where: { id: params.sessionId },
          data: {
            googleEventId,
            googleEventHtmlLink,
            googleCalendarOwnerId: authCtx.ownerUserId,
            ...(resolvedMeetingUrl ? { meetingUrl: resolvedMeetingUrl } : {}),
          },
        });
      }

      return {
        synced: Boolean(googleEventId),
        googleEventId,
        googleEventHtmlLink,
        googleCalendarOwnerId: authCtx.ownerUserId,
        meetingUrl: resolvedMeetingUrl,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec création événement Google Agenda pour session ${params.sessionId}: ${msg}`,
      );
      return { synced: false };
    }
  }

  async syncSessionReschedule(params: {
    googleCalendarOwnerId: string;
    googleEventId: string;
    titre: string;
    notes?: string | null;
    dateDebut: Date;
    dateFin: Date;
    meetingUrl?: string | null;
  }): Promise<boolean> {
    const authCtx = await this.getAuthorizedCalendarClient(
      params.googleCalendarOwnerId,
    );
    if (!authCtx) {
      return false;
    }

    const descriptionParts = [`Session de mentoring ACCEENT : ${params.titre}`];
    if (params.notes) {
      descriptionParts.push(`\nOrdre du jour / Notes :\n${params.notes}`);
    }
    if (params.meetingUrl) {
      descriptionParts.push(`\nLien visioconférence : ${params.meetingUrl}`);
    }

    try {
      await authCtx.calendar.events.patch({
        calendarId: authCtx.calendarId,
        eventId: params.googleEventId,
        sendUpdates: 'all',
        requestBody: {
          summary: `[ACCEENT Mentoring] ${params.titre}`,
          description: descriptionParts.join('\n'),
          start: {
            dateTime: params.dateDebut.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          end: {
            dateTime: params.dateFin.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
        },
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec mise à jour événement Google Agenda (${params.googleEventId}): ${msg}`,
      );
      return false;
    }
  }

  async syncSessionCancellation(params: {
    googleCalendarOwnerId: string;
    googleEventId: string;
  }): Promise<boolean> {
    const authCtx = await this.getAuthorizedCalendarClient(
      params.googleCalendarOwnerId,
    );
    if (!authCtx) {
      return false;
    }

    try {
      await authCtx.calendar.events.delete({
        calendarId: authCtx.calendarId,
        eventId: params.googleEventId,
        sendUpdates: 'all',
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec suppression événement Google Agenda (${params.googleEventId}): ${msg}`,
      );
      return false;
    }
  }

  async syncExistingUpcomingSessions(userId: string) {
    const upcomingUnsynced = await this.prisma.mentorshipSession.findMany({
      where: {
        OR: [{ mentorId: userId }, { menteeId: userId }],
        status: { in: [SessionStatus.SCHEDULED, SessionStatus.RESCHEDULED] },
        dateFin: { gte: new Date() },
        googleEventId: null,
      },
      include: {
        mentor: { select: { id: true, nom: true, prenom: true, email: true } },
        mentee: { select: { id: true, nom: true, prenom: true, email: true } },
      },
      orderBy: { dateDebut: 'asc' },
      take: 25,
    });

    let syncedCount = 0;
    for (const session of upcomingUnsynced) {
      const res = await this.syncSessionCreation({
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
      if (res.synced) {
        syncedCount += 1;
      }
    }

    return {
      syncedCount,
      totalCandidates: upcomingUnsynced.length,
    };
  }

  async createMasterclassCalendarEvent(params: {
    creatorUserId: string;
    masterclassId: string;
    titre: string;
    intervenant: string;
    description: string;
    dateSession: Date;
    dureeMinutes: number;
    existingLienLive?: string | null;
  }): Promise<{
    eventId: string | null;
    htmlLink: string | null;
    ownerUserId: string | null;
    lienLive: string | null;
  }> {
    const authCtx = await this.getAuthorizedCalendarClient(params.creatorUserId);
    if (!authCtx) {
      return {
        eventId: null,
        htmlLink: null,
        ownerUserId: null,
        lienLive: params.existingLienLive ?? null,
      };
    }

    const endDate = new Date(
      params.dateSession.getTime() + Math.max(15, params.dureeMinutes) * 60_000,
    );
    const shouldCreateMeet = !params.existingLienLive;

    try {
      const inserted = await authCtx.calendar.events.insert({
        calendarId: authCtx.calendarId,
        conferenceDataVersion: shouldCreateMeet ? 1 : 0,
        requestBody: {
          summary: `[Masterclass ACCEENT] ${params.titre}`,
          description: `Intervenant : ${params.intervenant}\n\n${params.description}`,
          start: {
            dateTime: params.dateSession.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          end: {
            dateTime: endDate.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          ...(shouldCreateMeet
            ? {
                conferenceData: {
                  createRequest: {
                    requestId: `acceent-mc-${params.masterclassId}-${Date.now()}`,
                    conferenceSolutionKey: { type: 'hangoutsMeet' },
                  },
                },
              }
            : {}),
        },
      });

      const meetUrl =
        inserted.data.hangoutLink ??
        inserted.data.conferenceData?.entryPoints?.find(
          (ep) => ep.entryPointType === 'video' && ep.uri,
        )?.uri ??
        null;

      return {
        eventId: inserted.data.id ?? null,
        htmlLink: inserted.data.htmlLink ?? null,
        ownerUserId: authCtx.ownerUserId,
        lienLive: params.existingLienLive || meetUrl,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec création événement Google Agenda pour masterclass ${params.masterclassId}: ${msg}`,
      );
      return {
        eventId: null,
        htmlLink: null,
        ownerUserId: null,
        lienLive: params.existingLienLive ?? null,
      };
    }
  }

  async updateMasterclassCalendarEvent(params: {
    googleCalendarOwnerId: string;
    googleEventId: string;
    titre: string;
    intervenant: string;
    description: string;
    dateSession: Date;
    dureeMinutes: number;
    lienLive?: string | null;
  }): Promise<boolean> {
    const authCtx = await this.getAuthorizedCalendarClient(
      params.googleCalendarOwnerId,
    );
    if (!authCtx) {
      return false;
    }

    const endDate = new Date(
      params.dateSession.getTime() + Math.max(15, params.dureeMinutes) * 60_000,
    );
    const descriptionParts = [
      `Intervenant : ${params.intervenant}`,
      '',
      params.description,
    ];
    if (params.lienLive) {
      descriptionParts.push('', `Lien Live : ${params.lienLive}`);
    }

    try {
      await authCtx.calendar.events.patch({
        calendarId: authCtx.calendarId,
        eventId: params.googleEventId,
        requestBody: {
          summary: `[Masterclass ACCEENT] ${params.titre}`,
          description: descriptionParts.join('\n'),
          start: {
            dateTime: params.dateSession.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
          end: {
            dateTime: endDate.toISOString(),
            timeZone: DEFAULT_TIMEZONE,
          },
        },
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec mise à jour événement Google Agenda masterclass (${params.googleEventId}): ${msg}`,
      );
      return false;
    }
  }

  async deleteMasterclassCalendarEvent(params: {
    googleCalendarOwnerId: string;
    googleEventId: string;
  }): Promise<boolean> {
    const authCtx = await this.getAuthorizedCalendarClient(
      params.googleCalendarOwnerId,
    );
    if (!authCtx) {
      return false;
    }

    try {
      await authCtx.calendar.events.delete({
        calendarId: authCtx.calendarId,
        eventId: params.googleEventId,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Échec suppression événement Google Agenda masterclass (${params.googleEventId}): ${msg}`,
      );
      return false;
    }
  }
}
