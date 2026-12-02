import dns from 'node:dns';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';

dns.setDefaultResultOrder('ipv4first');

const TRANSIENT_PG_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  '57P01',
  '08006',
  '08003',
  '08001',
]);

const TRANSIENT_PG_MESSAGE_RE =
  /Connection terminated|connection timeout|timeout expired|timeout exceeded|Client has encountered a connection error|socket hang up|ETIMEDOUT|ECONNRESET/i;

export function isTransientDatabaseError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as {
    code?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  if (typeof candidate.code === 'string' && TRANSIENT_PG_CODES.has(candidate.code)) {
    return true;
  }
  if (
    typeof candidate.message === 'string' &&
    TRANSIENT_PG_MESSAGE_RE.test(candidate.message)
  ) {
    return true;
  }
  if (candidate.cause && candidate.cause !== err) {
    return isTransientDatabaseError(candidate.cause);
  }
  return false;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isReadOnlySelectQuery(queryTextOrConfig: unknown): boolean {
  const sql =
    typeof queryTextOrConfig === 'string'
      ? queryTextOrConfig
      : queryTextOrConfig &&
          typeof queryTextOrConfig === 'object' &&
          'text' in queryTextOrConfig &&
          typeof (queryTextOrConfig as { text?: unknown }).text === 'string'
        ? (queryTextOrConfig as { text: string }).text
        : '';
  return /^\s*SELECT\b/i.test(sql);
}

function attachTransientRetryToPool(pool: pg.Pool, logger: Logger): pg.Pool {
  const rawQuery = pool.query.bind(pool) as (
    ...args: unknown[]
  ) => Promise<unknown>;
  const rawConnect = pool.connect.bind(pool) as (
    ...args: unknown[]
  ) => Promise<pg.PoolClient>;

  // Réessai automatique transparent sur les requêtes SELECT idempotentes en cas de coupure TCP/NAT
  (pool as unknown as { query: (...args: unknown[]) => unknown }).query = (
    ...args: unknown[]
  ) => {
    const hasCallback = typeof args[args.length - 1] === 'function';
    if (hasCallback || !isReadOnlySelectQuery(args[0])) {
      return rawQuery(...args);
    }

    return (async () => {
      const delays = [1_000, 2_500];
      let lastError: unknown;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          return await rawQuery(...args);
        } catch (err) {
          lastError = err;
          if (!isTransientDatabaseError(err) || attempt === delays.length) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : 'erreur réseau';
          logger.warn(
            `[Pool PG] Requête SELECT interrompue (${msg}) — nouvelle tentative ${attempt + 1}/${delays.length}...`,
          );
          await delayMs(delays[attempt]);
        }
      }
      throw lastError;
    })();
  };

  // Réessai automatique lors de l'acquisition initiale d'un client du pool (avant tout SQL)
  (pool as unknown as { connect: (...args: unknown[]) => unknown }).connect = (
    ...args: unknown[]
  ) => {
    if (args.length > 0 && typeof args[0] === 'function') {
      return rawConnect(...args);
    }

    return (async () => {
      const delays = [1_000, 2_500];
      let lastError: unknown;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          return await rawConnect();
        } catch (err) {
          lastError = err;
          if (!isTransientDatabaseError(err) || attempt === delays.length) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : 'timeout connexion';
          logger.warn(
            `[Pool PG] Acquisition connexion échouée (${msg}) — nouvelle tentative ${attempt + 1}/${delays.length}...`,
          );
          await delayMs(delays[attempt]);
        }
      }
      throw lastError;
    })();
  };

  return pool;
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private readonly pgPool: pg.Pool;

  constructor(configService: ConfigService) {
    const logger = new Logger(PrismaService.name);
    const connectionString =
      configService.get<string>('DATABASE_URL') ||
      process.env.DATABASE_URL ||
      '';

    const configuredMax = Number(
      configService.get<string>('DB_POOL_MAX') || process.env.DB_POOL_MAX || 8,
    );
    const maxConnections = Number.isFinite(configuredMax)
      ? Math.max(2, Math.min(20, Math.floor(configuredMax)))
      : 8;

    const pool = attachTransientRetryToPool(
      new pg.Pool({
        connectionString,
        max: maxConnections,
        idleTimeoutMillis: 20_000,
        connectionTimeoutMillis: 15_000,
        maxLifetimeSeconds: 240,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000,
      }),
      logger,
    );

    const adapter = new PrismaPg(pool, {
      disposeExternalPool: true,
      onPoolError: (err) => {
        logger.warn(`Connexion inactive du pool PostgreSQL recyclée: ${err.message}`);
      },
      onConnectionError: (err) => {
        logger.warn(`Incident socket PostgreSQL détecté: ${err.message}`);
      },
    });

    super({ adapter });
    this.pgPool = pool;
  }

  async onModuleInit() {
    try {
      await this.$connect();
      await this.pgPool.query('SELECT 1');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'erreur inconnue';
      this.logger.warn(
        `Préchauffage initial PostgreSQL différé (${msg}) — reconnexion à la première requête.`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
