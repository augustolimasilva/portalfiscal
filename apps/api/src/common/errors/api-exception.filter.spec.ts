import {
  BadRequestException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  let filter: ApiExceptionFilter;
  let statusCode = 0;
  let body: Record<string, unknown> = {};
  const headers = new Map<string, string>();
  const warnSpy = vi.fn();

  beforeEach(() => {
    filter = new ApiExceptionFilter();
    statusCode = 0;
    body = {};
    headers.clear();
    warnSpy.mockReset();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(warnSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function host(request: Record<string, unknown> = {}) {
    const response = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        body = payload;
        return this;
      },
      getHeader(name: string) {
        return headers.get(name.toLowerCase());
      },
      setHeader(name: string, value: string) {
        headers.set(name.toLowerCase(), value);
      },
    };
    return {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    };
  }

  it('mapeia PayloadTooLarge para BATCH_TOO_LARGE', () => {
    filter.catch(new PayloadTooLargeException('File too large'), host() as never);
    expect(statusCode).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(String(body.message)).toMatch(/10 MiB/i);
    expect(body.correlationId).toBeTruthy();
    expect(body.correlationId).not.toBe('unknown');
  });

  it('mapeia entity.too.large do body-parser para BATCH_TOO_LARGE', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
    });
    filter.catch(err, host() as never);
    expect(statusCode).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
  });

  it('mapeia entity.parse.failed para VALIDATION_FAILED e loga correlationId', () => {
    const err = Object.assign(
      new SyntaxError("Expected property name or '}' in JSON at position 1"),
      { type: 'entity.parse.failed', status: 400 },
    );
    filter.catch(err, host({ correlationId: 'corr-json-1' }) as never);
    expect(statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(body.message).toBe('JSON inválido no corpo da requisição');
    expect(body.correlationId).toBe('corr-json-1');
    expect(warnSpy).toHaveBeenCalled();
    const logged = warnSpy.mock.calls[0]?.[0] as { correlationId?: string };
    expect(logged.correlationId).toBe('corr-json-1');
  });

  it('não trata 404 de rota com "json" no path como JSON inválido', () => {
    filter.catch(
      new NotFoundException('Cannot GET /api/v1/clients/json/risk-summary'),
      host() as never,
    );
    expect(statusCode).toBe(HttpStatus.NOT_FOUND);
    expect(body.message).not.toBe('JSON inválido no corpo da requisição');
  });

  it('traduz HttpException 400 com mensagem de JSON.parse do body-parser', () => {
    filter.catch(
      new BadRequestException(
        "Expected property name or '}' in JSON at position 1 (line 1 column 2)",
      ),
      host({ correlationId: 'corr-wrap-1' }) as never,
    );
    expect(statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(body.message).toBe('JSON inválido no corpo da requisição');
    expect(warnSpy).toHaveBeenCalled();
  });
});
