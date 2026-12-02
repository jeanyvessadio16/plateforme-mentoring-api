import dns from 'node:dns';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { httpOptimizationMiddleware } from './common/middleware/http-optimization.middleware.js';

// Privilégier IPv4 en premier (indispensable sur réseaux mobiles / 4G sans routage IPv6)
dns.setDefaultResultOrder('ipv4first');

const UPLOAD_ROUTE_PREFIXES = [
  '/api/v1/auth/register',
  '/api/v1/users/me/avatar',
  '/api/v1/mentors',
  '/api/v1/sessions',
  '/api/v1/masterclasses',
  '/api/v1/conversations',
];
const DEFAULT_MAX_BODY_BYTES = 256 * 1024; // 256 Ko

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });

  // Prise en compte sécurisée du premier reverse-proxy (Render, Railway, Nginx, Cloudflare)
  app.set('trust proxy', 1);

  // Restreindre les payloads volumineux (jusqu'à 10 Mo) aux seules routes d'upload Base64 ;
  // bloquer au-delà de 256 Ko (en-tête Content-Length et flux entrant) sur toutes les autres routes.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const path = req.originalUrl?.split('?')[0] || req.url || '';
    const isUploadRoute = UPLOAD_ROUTE_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    );
    if (isUploadRoute) {
      next();
      return;
    }

    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > DEFAULT_MAX_BODY_BYTES) {
      res.status(413).json({
        statusCode: 413,
        error: 'Payload Too Large',
        message: 'La taille de la requête dépasse la limite autorisée (256 Ko).',
      });
      return;
    }

    let receivedBytes = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) {
        return;
      }
      receivedBytes += chunk.length;
      if (receivedBytes > DEFAULT_MAX_BODY_BYTES) {
        aborted = true;
        if (!res.headersSent) {
          res.status(413).json({
            statusCode: 413,
            error: 'Payload Too Large',
            message: 'La taille de la requête dépasse la limite autorisée (256 Ko).',
          });
        }
        req.destroy();
      }
    });

    next();
  });

  app.useBodyParser('json', { limit: '10mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '256kb' });

  // 1. Sécurité des en-têtes HTTP (Helmet) & Compression/Cache faible débit (§34)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(httpOptimizationMiddleware);

  // 2. Cross-Origin Resource Sharing (CORS)
  const defaultAllowedOrigins = [
    'https://acceent-mentoring.vercel.app',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const envOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',')
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [];
  const allowedOrigins = Array.from(
    new Set([...defaultAllowedOrigins, ...envOrigins]),
  );

  app.enableCors({
    origin: allowedOrigins,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Accept',
      'X-Requested-With',
    ],
    credentials: true,
  });

  // 3. Préfixe global des routes API
  app.setGlobalPrefix('api/v1', {
    exclude: ['/'],
  });

  // 4. Pipe de validation global pour les DTOs
  // SÉCURITÉ : enableImplicitConversion est désactivé pour éviter que la chaîne "false"
  // ne soit évaluée à `true` via Boolean("false") avant les validateurs.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  // 5. Documentation OpenAPI / Swagger
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Mentoring Platform API')
    .setDescription(
      'Documentation officielle de l’API RESTful pour la plateforme digitale de mentoring, compétences, réseaux et opportunités.',
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Entrez votre jeton JWT Supabase (Bearer token)',
      },
      'JWT-auth',
    )
    .addTag('Santé & Système', 'Endpoints de vérification de l’état de l’API')
    .addTag('Authentification', 'F01 - Inscription, synchronisation et sessions')
    .addTag('Utilisateurs & Profils', 'F02 & F03 - Profils bénéficiaires et mentors')
    .addTag('Mentors', 'F03 & F06 - Candidatures, disponibilités et catalogue des mentors')
    .addTag('Diagnostic', 'F04 - Questionnaire de diagnostic des compétences et besoins')
    .addTag('Matching', 'F05 & F06 - Moteur de recommandation multicritère et recherche')
    .addTag('Mentoring', 'F07 & F08 - Demandes d’accompagnement et parcours de mentoring')
    .addTag('Agenda & Sessions', 'F09 - Disponibilités et réservations de créneaux')
    .addTag('Messagerie', 'F10 - Conversations directes et pièces jointes')
    .addTag('Masterclasses', 'F11 - Sessions collectives live et replay')
    .addTag('Opportunités', 'F12 - Emplois, stages, bourses et concours')
    .addTag('Tableaux de Bord', 'F13 & F14 - Synthèses bénéficiaires et mentors')
    .addTag('Notifications', 'F15 - Alertes in-app et e-mail')
    .addTag('Administration', 'F16 & F17 - Modération, KPIs et exportations de données')
    .build();

  const enableSwagger =
    process.env.NODE_ENV !== 'production' ||
    process.env.ENABLE_SWAGGER === 'true';
  if (enableSwagger) {
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      customSiteTitle: 'Documentation API — Mentoring Platform',
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  // 6. Démarrage de l'écoute HTTP
  const port = Number(process.env.PORT) || 3001;
  await app.listen(port, '0.0.0.0');

  logger.log(`🚀 Serveur actif sur : http://localhost:${port}`);
  if (enableSwagger) {
    logger.log(
      `📚 Documentation Swagger accessible sur : http://localhost:${port}/api/docs`,
    );
  }
}

await bootstrap();
