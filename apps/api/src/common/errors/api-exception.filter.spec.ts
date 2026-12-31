import { HttpStatus, PayloadTooLargeException } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  let filter: ApiExceptionFilter;
  let statusCode = 0;
  let body: Record<string, unknown> = {};
  const headers = new Map<string, string>();

  beforeEach(() => {
    filter = new ApiExceptionFilter();
    statusCode = 0;
    body = {};
    headers.clear();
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

  it('mapeia JSON malformado para VALIDATION_FAILED em português', () => {
    filter.catch(
      new SyntaxError(
        "Expected property name or '}' in JSON at position 1",
      ),
      host() as never,
    );
    expect(statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(body.message).toBe('JSON inválido no corpo da requisição');
    expect(body.correlationId).toBeTruthy();
    expect(body.correlationId).not.toBe('unknown');
  });
});
