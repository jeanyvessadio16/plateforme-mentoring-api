import { brotliDecompressSync } from 'node:zlib';
import { describe, it, expect, vi } from 'vitest';
import type { Request, Response } from 'express';
import { httpOptimizationMiddleware } from './http-optimization.middleware.js';

describe('httpOptimizationMiddleware', () => {
  it('sets short public Cache-Control on anonymous public GET endpoints and compresses large JSON payloads', () => {
    const headers = new Map<string, string>();
    let sentPayload: unknown = null;

    const req = {
      method: 'GET',
      originalUrl: '/api/v1/mentors?page=1',
      url: '/api/v1/mentors?page=1',
      headers: {
        'accept-encoding': 'br, gzip',
      },
    } as unknown as Request;

    const res = {
      headersSent: false,
      getHeader: (name: string) => headers.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      send(body?: unknown) {
        sentPayload = body;
        return this;
      },
    } as unknown as Response;

    const next = vi.fn();
    httpOptimizationMiddleware(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(headers.get('cache-control')).toBe(
      'public, max-age=30, stale-while-revalidate=60',
    );

    const largeObject = { items: Array.from({ length: 80 }, (_, i) => `mentor-${i}-description-longue`) };
    res.send(largeObject);

    expect(headers.get('content-encoding')).toBe('br');
    expect(Buffer.isBuffer(sentPayload)).toBe(true);
    const decoded = JSON.parse(
      brotliDecompressSync(sentPayload as Buffer).toString('utf8'),
    );
    expect(decoded.items).toHaveLength(80);

    const privateHeaders = new Map<string, string>();
    const privateReq = {
      method: 'GET',
      originalUrl: '/api/v1/mentors/me',
      url: '/api/v1/mentors/me',
      headers: {},
    } as unknown as Request;
    const privateRes = {
      headersSent: false,
      getHeader: (name: string) => privateHeaders.get(name.toLowerCase()),
      setHeader: (name: string, value: string) => {
        privateHeaders.set(name.toLowerCase(), value);
      },
      send(_body?: unknown) {
        return this;
      },
    } as unknown as Response;

    httpOptimizationMiddleware(privateReq, privateRes, vi.fn());
    expect(privateHeaders.get('cache-control')).toBeUndefined();
  });
});
