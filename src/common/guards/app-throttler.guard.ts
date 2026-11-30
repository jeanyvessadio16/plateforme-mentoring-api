import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Guard de limitation de débit adapté aux architectures SSR (Next.js Server Actions -> NestJS)
 * et reverse-proxy :
 * - Requêtes authentifiées (ou portant un jeton Bearer) : clé isolée par identité au lieu d'une
 *   IP unique partagée par le serveur SSR.
 * - Routes publiques d'authentification (`login`, `forgot-password`, `verify-otp`) : clé combinant
 *   IP cliente et e-mail normalisé lorsqu'il est fourni, évitant qu'un attaquant ne bloque tous
 *   les utilisateurs passant par le même noeud Next.js.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    if (req.user?.id) {
      return `user:${req.user.id}`;
    }

    const authHeader =
      typeof req.headers?.authorization === 'string'
        ? req.headers.authorization.trim()
        : '';
    if (authHeader.startsWith('Bearer ') && authHeader.length > 24) {
      return `token:${authHeader.slice(-24)}`;
    }

    const forwarded =
      typeof req.headers?.['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : '';
    const clientIp = req.ip || forwarded || 'unknown-ip';

    const rawEmail =
      req.body && typeof req.body === 'object' && typeof req.body.email === 'string'
        ? req.body.email.trim().toLowerCase().slice(0, 120)
        : '';
    if (rawEmail) {
      return `ip:${clientIp}:email:${rawEmail}`;
    }

    return `ip:${clientIp}`;
  }
}
