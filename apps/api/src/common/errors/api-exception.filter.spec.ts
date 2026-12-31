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

  it('mapeia PayloadTooLarge (arquivo/XML) para BATCH_TOO_LARGE 10 MiB', () => {
    filter.catch(new PayloadTooLargeException('File too large'), host() as never);
    expect(statusCode).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(body.message).toBe('Arquivo ou XML excede o limite de 10 MiB');
    expect(body.correlationId).toBeTruthy();
    expect(body.correlationId).not.toBe('unknown');
  });

  it('mapeia entity.too.large em audits/xml para mensagem de 14 MB', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
      bodyLimitKind: 'public-xml',
    });
    filter.catch(
      err,
      host({
        correlationId: 'corr-413-1',
        method: 'POST',
        path: '/api/v1/audits/xml',
      }) as never,
    );
    expect(statusCode).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(body.message).toBe(
      'Corpo da requisição excede o limite de 14 MB',
    );
    expect(body.correlationId).toBe('corr-413-1');
    expect(warnSpy).toHaveBeenCalled();
    const logged = warnSpy.mock.calls[0]?.[0] as { correlationId?: string };
    expect(logged.correlationId).toBe('corr-413-1');
  });

  it('mapeia entity.too.large nas demais rotas para mensagem de 100 KB', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
      bodyLimitKind: 'default',
    });
    filter.catch(
      err,
      host({
        correlationId: 'corr-413-2',
        method: 'POST',
        path: '/api/auth/login',
      }) as never,
    );
    expect(statusCode).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(body.message).toBe(
      'Corpo da requisição excede o limite de 100 KB',
    );
    expect(warnSpy).toHaveBeenCalled();
  });

  it('mapeia entity.parse.failed para VALIDATION_FAILED e loga correlationId', () => {
    const err = Object.assign(
      new Error('Unexpected end of JSON input'),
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

  it('detecta entity.parse.failed via cause (Nest BadRequestException)', () => {
    const original = Object.assign(
      new SyntaxError("Unexpected token 'a', \"abc\" is not valid JSON"),
      { type: 'entity.parse.failed', status: 400 },
    );
    const wrapped = new BadRequestException(original.message);
    Object.assign(wrapped, { cause: original });
    filter.catch(wrapped, host({ correlationId: 'corr-cause-1' }) as never);
    expect(statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(body.message).toBe('JSON inválido no corpo da requisição');
    expect(warnSpy).toHaveBeenCalled();
    const logged = warnSpy.mock.calls[0]?.[0] as { correlationId?: string };
    expect(logged.correlationId).toBe('corr-cause-1');
  });

  it('não trata 404 de rota com "json" no path como JSON inválido', () => {
    filter.catch(
      new NotFoundException('Cannot GET /api/v1/clients/json/risk-summary'),
      host() as never,
    );
    expect(statusCode).toBe(HttpStatus.NOT_FOUND);
    expect(body.code).toBe(ErrorCodes.NOT_FOUND);
    expect(body.message).toBe('Rota não encontrada.');
    expect(body.message).not.toBe('JSON inválido no corpo da requisição');
  });

  it('traduz NotFoundException Cannot METHOD para NOT_FOUND em português', () => {
    filter.catch(
      new NotFoundException('Cannot POST /api/v1/foo.json'),
      host({ correlationId: 'corr-404-1' }) as never,
    );
    expect(statusCode).toBe(HttpStatus.NOT_FOUND);
    expect(body.code).toBe(ErrorCodes.NOT_FOUND);
    expect(body.message).toBe('Rota não encontrada.');
    expect(body.correlationId).toBe('corr-404-1');
  });

  it('não traduz BadRequestException sem type/cause de body-parser por regex de mensagem', () => {
    filter.catch(
      new BadRequestException(
        "Expected property name or '}' in JSON at position 1 (line 1 column 2)",
      ),
      host({ correlationId: 'corr-no-type' }) as never,
    );
    expect(statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    // Sem type/cause: mantém a mensagem original (não inventa via regex).
    expect(body.message).toBe(
      "Expected property name or '}' in JSON at position 1 (line 1 column 2)",
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
