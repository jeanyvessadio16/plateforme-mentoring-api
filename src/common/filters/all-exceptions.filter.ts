import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isTransientDatabaseError } from '../../core/database/prisma.service.js';

const PRISMA_TIMEOUT_OR_POOL_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
]);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] =
      'Une erreur interne est survenue sur le serveur.';
    let error = 'Internal Server Error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const body = exceptionResponse as {
          message?: string | string[];
          error?: string;
        };
        message = body.message || exception.message;
        error = body.error || error;
      } else if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      }
    } else if (
      exception &&
      typeof exception === 'object' &&
      'code' in exception &&
      typeof (exception as { code?: unknown }).code === 'string'
    ) {
      const prismaErr = exception as {
        code: string;
        meta?: { target?: unknown; modelName?: unknown };
      };
      if (prismaErr.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        const target = prismaErr.meta?.target;
        message = `Un enregistrement existe déjà avec cette valeur unique (${Array.isArray(target) ? target.join(', ') : 'champ unique'}).`;
        error = 'Conflict';
      } else if (prismaErr.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'L’enregistrement demandé est introuvable.';
        error = 'Not Found';
      } else if (prismaErr.code === 'P2003') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Contrainte de clé étrangère non respectée.';
        error = 'Foreign Key Constraint Failed';
      } else if (
        PRISMA_TIMEOUT_OR_POOL_CODES.has(prismaErr.code) ||
        isTransientDatabaseError(exception)
      ) {
        status = HttpStatus.SERVICE_UNAVAILABLE;
        message =
          'La connexion à la base de données a expiré temporairement. Veuillez réessayer dans quelques instants.';
        error = 'Service Unavailable';
        const modelInfo =
          typeof prismaErr.meta?.modelName === 'string'
            ? ` (modèle ${prismaErr.meta.modelName})`
            : '';
        this.logger.warn(
          `Timeout/indisponibilité base de données [${prismaErr.code}]${modelInfo} sur ${request.method} ${request.url}`,
        );
      } else {
        this.logger.error(`Erreur Prisma non gérée: ${JSON.stringify(exception)}`);
      }
    } else if (isTransientDatabaseError(exception)) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      message =
        'La connexion à la base de données a expiré temporairement. Veuillez réessayer dans quelques instants.';
      error = 'Service Unavailable';
      const errMsg =
        exception instanceof Error ? exception.message : 'erreur réseau';
      this.logger.warn(
        `Timeout réseau base de données (${errMsg}) sur ${request.method} ${request.url}`,
      );
    } else {
      const errText =
        exception instanceof Error
          ? exception.stack || exception.message
          : JSON.stringify(exception);
      this.logger.error(`Exception inattendue: ${errText}`);
    }

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      error,
      message,
    });
  }
}
