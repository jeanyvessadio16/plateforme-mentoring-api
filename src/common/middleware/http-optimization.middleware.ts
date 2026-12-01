import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const PUBLIC_CACHEABLE_PREFIXES = [
  '/api/v1/mentors',
  '/api/v1/masterclasses',
  '/api/v1/opportunities',
  '/api/v1/dashboards/public-stats',
  '/api/v1/health',
];

const PRIVATE_SUBPATH_REGEX = /\/(me|access|registrations|favorite)(\/|$)/;
const MIN_COMPRESS_BYTES = 1024;

function isPublicCacheableGet(req: Request, path: string): boolean {
  if (req.method !== 'GET' || req.headers.authorization) {
    return false;
  }
  const matchesPrefix = PUBLIC_CACHEABLE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
  if (!matchesPrefix) {
    return false;
  }
  return !PRIVATE_SUBPATH_REGEX.test(path);
}

function isCompressibleContentType(contentType: string): boolean {
  const lowered = contentType.toLowerCase();
  return (
    lowered.includes('application/json') ||
    lowered.includes('text/') ||
    lowered.includes('application/javascript') ||
    lowered.includes('image/svg+xml')
  );
}

/**
 * Middleware d'optimisation réseau (§34 Performance & Faible débit) :
 * - Cache HTTP court (`public, max-age=30, stale-while-revalidate=60`) sur les catalogues publics anonymes ;
 * - Compression Brotli / Gzip native (`node:zlib`) des réponses texte/JSON >= 1 Ko.
 */
export function httpOptimizationMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const path = req.originalUrl?.split('?')[0] || req.url || '';

  if (isPublicCacheableGet(req, path) && !res.getHeader('Cache-Control')) {
    res.setHeader(
      'Cache-Control',
      'public, max-age=30, stale-while-revalidate=60',
    );
  }

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const supportsBrotli = /\bbr\b/i.test(acceptEncoding);
  const supportsGzip = /\bgzip\b/i.test(acceptEncoding);

  if (!supportsBrotli && !supportsGzip) {
    next();
    return;
  }

  const originalSend = res.send.bind(res);
  res.send = function compressedSend(body?: any): Response {
    if (
      res.headersSent ||
      res.getHeader('Content-Encoding') ||
      req.method === 'HEAD' ||
      body === undefined ||
      body === null
    ) {
      return originalSend(body);
    }

    let rawBuffer: Buffer | null = null;
    if (Buffer.isBuffer(body)) {
      rawBuffer = body;
    } else if (typeof body === 'string') {
      rawBuffer = Buffer.from(body, 'utf8');
    } else if (typeof body === 'object') {
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      rawBuffer = Buffer.from(JSON.stringify(body), 'utf8');
    }

    const contentType = String(res.getHeader('Content-Type') || '');
    if (
      !rawBuffer ||
      rawBuffer.length < MIN_COMPRESS_BYTES ||
      (contentType && !isCompressibleContentType(contentType))
    ) {
      return originalSend(body);
    }

    const existingVary = String(res.getHeader('Vary') || '');
    if (!existingVary.toLowerCase().includes('accept-encoding')) {
      res.setHeader(
        'Vary',
        existingVary ? `${existingVary}, Accept-Encoding` : 'Accept-Encoding',
      );
    }

    try {
      const compressed = supportsBrotli
        ? brotliCompressSync(rawBuffer, {
            params: {
              [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
            },
          })
        : gzipSync(rawBuffer, { level: 6 });

      res.setHeader('Content-Encoding', supportsBrotli ? 'br' : 'gzip');
      res.setHeader('Content-Length', String(compressed.length));
      return originalSend(compressed);
    } catch {
      return originalSend(body);
    }
  };

  next();
}
