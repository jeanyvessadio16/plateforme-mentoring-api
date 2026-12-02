import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { ALLOW_UNREGISTERED_KEY } from '../decorators/allow-unregistered.decorator.js';
import {
  isAccessTokenRevoked,
  onAuthUserCacheInvalidate,
} from '../security/token-revocation.js';
import {
  PrismaService,
  isTransientDatabaseError,
} from '../../core/database/prisma.service.js';
import { AccountStatus } from '../../generated/prisma/client.js';

const USER_GUARD_CACHE_TTL_MS = 4_000;
const MAX_USER_GUARD_CACHE_SIZE = 500;

type GuardResolvedUser = NonNullable<
  Awaited<ReturnType<SupabaseAuthGuard['fetchUserFromDb']>>
>;

interface CachedGuardUserEntry {
  user: GuardResolvedUser;
  expiresAtMs: number;
}

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  private readonly logger = new Logger(SupabaseAuthGuard.name);
  private jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
  private expectedIssuer: string | undefined;
  private readonly inflightLookups = new Map<
    string,
    Promise<GuardResolvedUser | null>
  >();
  private readonly userCache = new Map<string, CachedGuardUserEntry>();

  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const jwksUrl = this.configService.get<string>('SUPABASE_JWKS_URL');
    this.expectedIssuer = this.resolveExpectedIssuer(jwksUrl);
    if (jwksUrl) {
      try {
        this.jwks = createRemoteJWKSet(new URL(jwksUrl));
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Impossible d'initialiser le JWKS Supabase: ${errMsg}`);
      }
    }

    onAuthUserCacheInvalidate((supabaseUid) => {
      if (supabaseUid) {
        this.userCache.delete(supabaseUid);
      } else {
        this.userCache.clear();
      }
    });
  }

  private resolveExpectedIssuer(jwksUrl?: string): string | undefined {
    const supabaseUrl = this.configService.get<string>('SUPABASE_URL')?.trim();
    if (supabaseUrl && /^https?:\/\//i.test(supabaseUrl)) {
      return `${supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
    }
    if (jwksUrl) {
      try {
        const parsed = new URL(jwksUrl);
        if (parsed.pathname.startsWith('/auth/v1/')) {
          return `${parsed.origin}/auth/v1`;
        }
      } catch {
        // Ignorer URL mal formée
      }
    }
    return undefined;
  }

  private async fetchUserFromDb(supabaseUid: string) {
    try {
      return await this.prisma.user.findUnique({
        where: { supabaseUid },
        include: {
          profile: true,
          mentorProfile: true,
        },
      });
    } catch (err) {
      if (!isTransientDatabaseError(err)) {
        throw err;
      }
      this.logger.warn(
        `Nouvelle tentative de lecture profil guard après timeout transitoire (${supabaseUid})...`,
      );
      await new Promise((resolve) => setTimeout(resolve, 250));
      return this.prisma.user.findUnique({
        where: { supabaseUid },
        include: {
          profile: true,
          mentorProfile: true,
        },
      });
    }
  }

  private async resolveUserDeduplicated(
    supabaseUid: string,
  ): Promise<GuardResolvedUser | null> {
    const now = Date.now();
    const cached = this.userCache.get(supabaseUid);
    if (cached) {
      if (cached.expiresAtMs > now) {
        return cached.user;
      }
      this.userCache.delete(supabaseUid);
    }

    const existingPromise = this.inflightLookups.get(supabaseUid);
    if (existingPromise) {
      return existingPromise;
    }

    const lookupPromise = this.fetchUserFromDb(supabaseUid).finally(() => {
      this.inflightLookups.delete(supabaseUid);
    });

    this.inflightLookups.set(supabaseUid, lookupPromise);
    const user = await lookupPromise;

    if (
      user &&
      user.statutCompte !== AccountStatus.SUSPENDED &&
      user.statutCompte !== AccountStatus.REJECTED
    ) {
      if (this.userCache.size >= MAX_USER_GUARD_CACHE_SIZE) {
        const oldestKey = this.userCache.keys().next().value;
        if (oldestKey) {
          this.userCache.delete(oldestKey);
        }
      }
      this.userCache.set(supabaseUid, {
        user,
        expiresAtMs: Date.now() + USER_GUARD_CACHE_TTL_MS,
      });
    }

    return user;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      headers?: { authorization?: string };
      accessToken?: string;
      user?: Record<string, unknown>;
      authPayload?: JWTPayload;
    }>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('Jeton d’authentification manquant.');
    }

    if (!this.jwks) {
      const jwksUrl = this.configService.get<string>('SUPABASE_JWKS_URL');
      if (!jwksUrl) {
        throw new UnauthorizedException('Configuration SUPABASE_JWKS_URL manquante.');
      }
      this.expectedIssuer = this.resolveExpectedIssuer(jwksUrl);
      this.jwks = createRemoteJWKSet(new URL(jwksUrl));
    }

    let payload: JWTPayload;
    try {
      const verifyOptions = this.expectedIssuer
        ? { issuer: this.expectedIssuer, audience: 'authenticated' }
        : { audience: 'authenticated' };
      const result = await jwtVerify(token, this.jwks, verifyOptions);
      payload = result.payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Échec de validation JWT: ${msg}`);
      throw new UnauthorizedException('Jeton d’authentification invalide ou expiré.');
    }

    const supabaseUid = payload.sub;
    if (!supabaseUid) {
      throw new UnauthorizedException('Identifiant utilisateur manquant dans le jeton.');
    }

    if (
      isAccessTokenRevoked(
        token,
        supabaseUid,
        typeof payload.iat === 'number' ? payload.iat : undefined,
      )
    ) {
      this.userCache.delete(supabaseUid);
      throw new UnauthorizedException('Cette session a été révoquée. Veuillez vous reconnecter.');
    }

    request.accessToken = token;

    // Récupération dédupliquée de l'utilisateur en base de données
    const user = await this.resolveUserDeduplicated(supabaseUid);

    if (!user) {
      const allowUnregistered = this.reflector.getAllAndOverride<boolean>(
        ALLOW_UNREGISTERED_KEY,
        [context.getHandler(), context.getClass()],
      );

      if (!allowUnregistered) {
        throw new UnauthorizedException(
          'Compte utilisateur local introuvable. Veuillez synchroniser votre profil via /auth/sync.',
        );
      }

      request.user = {
        supabaseUid,
        email: payload.email,
        isRegistered: false,
      };
      request.authPayload = payload;
      return true;
    }

    if (user.statutCompte === AccountStatus.SUSPENDED) {
      this.userCache.delete(supabaseUid);
      throw new ForbiddenException('Votre compte a été suspendu par l’administration.');
    }

    if (user.statutCompte === AccountStatus.REJECTED) {
      this.userCache.delete(supabaseUid);
      throw new ForbiddenException('Votre candidature a été refusée par l’administration.');
    }

    request.user = {
      ...user,
      isRegistered: true,
    };
    request.authPayload = payload;

    return true;
  }

  private extractTokenFromHeader(request: {
    headers?: { authorization?: string };
  }): string | null {
    const authorization = request.headers?.authorization;
    if (!authorization) {
      return null;
    }
    const [type, token] = authorization.split(' ');
    return type === 'Bearer' ? token : null;
  }
}
