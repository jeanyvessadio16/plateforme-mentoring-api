import { describe, expect, it, vi } from 'vitest';
import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

describe('AllExceptionsFilter', () => {
  function createMockHost(method = 'GET', url = '/api/v1/auth/me') {
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ method, url }),
      }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
  }

  it('maps Prisma ETIMEDOUT error to HTTP 503 Service Unavailable without unhandled 500 error', () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = createMockHost('GET', '/api/v1/admin/stats');

    filter.catch(
      {
        code: 'ETIMEDOUT',
        meta: { modelName: 'User' },
        clientVersion: '7.10.1',
        name: 'PrismaClientKnownRequestError',
      },
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        error: 'Service Unavailable',
      }),
    );
  });

  it('maps pg-pool connection timeout Error to HTTP 503 Service Unavailable', () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = createMockHost();

    filter.catch(new Error('timeout exceeded when trying to connect'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 503,
        error: 'Service Unavailable',
      }),
    );
  });
});
