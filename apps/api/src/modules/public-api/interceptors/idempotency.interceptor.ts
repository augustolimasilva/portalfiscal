import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type { Response } from 'express';
import { Observable, from, of } from 'rxjs';
import { catchError, mergeMap, tap } from 'rxjs/operators';

import { ApiException } from '../../../common/errors/api.exception';
import type { ApiKeyAuthedRequest } from '../guards/api-key.guard';
import {
  IdempotencyService,
  validateIdempotencyKeyFormat,
} from '../idempotency.service';

/**
 * Aplica-se aos POST /api/v1/*. Ordem: ApiKeyGuard (rate limit) → este interceptor → handler.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: IdempotencyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<ApiKeyAuthedRequest>();
    const response = context.switchToHttp().getResponse<Response>();

    if (request.method.toUpperCase() !== 'POST') {
      return next.handle();
    }

    const auth = request.apiKeyAuth;
    if (!auth) {
      throw ApiException.unauthorized();
    }

    const header = request.headers['idempotency-key'];
    const rawKey = Array.isArray(header) ? header[0] : header;
    const format = validateIdempotencyKeyFormat(rawKey);
    if (format === 'missing') {
      throw new ApiException(
        ErrorCodes.IDEMPOTENCY_KEY_REQUIRED,
        'Header Idempotency-Key é obrigatório',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (format === 'invalid' || rawKey == null) {
      throw ApiException.validation(
        'Idempotency-Key deve ter 1–255 caracteres ASCII visíveis',
      );
    }

    const route = normalizeRoute(request);
    const bodyHash = this.idempotency.hashBody(canonicalizeBody(request));
    const redisKey = this.idempotency.buildRedisKey({
      apiKeyId: auth.apiKeyId,
      method: request.method,
      route,
      idempotencyKey: rawKey,
    });

    return from(
      this.idempotency.begin({ redisKey, bodyHash }),
    ).pipe(
      mergeMap((begin) => {
        if (begin.kind === 'conflict') {
          throw new ApiException(
            ErrorCodes.IDEMPOTENCY_KEY_REUSED,
            'Idempotency-Key já usada com corpo diferente',
            HttpStatus.CONFLICT,
          );
        }
        if (begin.kind === 'in_progress') {
          throw new ApiException(
            ErrorCodes.IDEMPOTENCY_REQUEST_IN_PROGRESS,
            'Requisição com esta Idempotency-Key ainda em andamento',
            425 as HttpStatus,
          );
        }
        if (begin.kind === 'replay') {
          response.setHeader('Idempotent-Replayed', 'true');
          response.status(begin.stored.status);
          if (begin.stored.headers) {
            for (const [k, v] of Object.entries(begin.stored.headers)) {
              response.setHeader(k, v);
            }
          }
          return of(begin.stored.response);
        }

        let captured: unknown;
        return next.handle().pipe(
          tap((data) => {
            captured = data;
          }),
          mergeMap((data) =>
            from(
              this.idempotency.complete({
                redisKey,
                bodyHash,
                status: response.statusCode || 200,
                response: data,
              }),
            ).pipe(mergeMap(() => of(data))),
          ),
          catchError((err: unknown) => {
            const status = extractStatus(err);
            if (status >= 500 || status === 0) {
              return from(this.idempotency.abandon(redisKey)).pipe(
                mergeMap(() => {
                  throw err;
                }),
              );
            }
            // 4xx ficam guardados (exceto se ainda não temos corpo de resposta).
            const payload = extractErrorBody(err) ?? captured ?? null;
            return from(
              this.idempotency.complete({
                redisKey,
                bodyHash,
                status: status || 400,
                response: payload,
              }),
            ).pipe(
              mergeMap(() => {
                throw err;
              }),
            );
          }),
        );
      }),
    );
  }
}

function normalizeRoute(request: ApiKeyAuthedRequest): string {
  const path = (request.route?.path as string | undefined) ?? request.path;
  // Mantém o path do controller sem params interpolados quando possível.
  const base = typeof path === 'string' ? path : request.path;
  return base.replace(/\/+$/, '') || '/';
}

function canonicalizeBody(request: ApiKeyAuthedRequest): Buffer {
  const file = (
    request as ApiKeyAuthedRequest & {
      file?: Express.Multer.File;
    }
  ).file;
  if (file?.buffer) {
    const fields = { ...request.body } as Record<string, unknown>;
    const keys = Object.keys(fields).sort();
    const fieldPart = keys
      .map((k) => `${k}=${String(fields[k] ?? '')}`)
      .join('&');
    return Buffer.concat([
      file.buffer,
      Buffer.from(`|${fieldPart}`, 'utf8'),
    ]);
  }
  if (Buffer.isBuffer(request.body)) {
    return request.body;
  }
  if (typeof request.body === 'string') {
    return Buffer.from(request.body, 'utf8');
  }
  return Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');
}

function extractStatus(err: unknown): number {
  if (err instanceof ApiException) {
    return err.getStatus();
  }
  if (
    err &&
    typeof err === 'object' &&
    'status' in err &&
    typeof (err as { status: unknown }).status === 'number'
  ) {
    return (err as { status: number }).status;
  }
  if (
    err &&
    typeof err === 'object' &&
    'getStatus' in err &&
    typeof (err as { getStatus: () => number }).getStatus === 'function'
  ) {
    return (err as { getStatus: () => number }).getStatus();
  }
  return 500;
}

function extractErrorBody(err: unknown): unknown {
  if (err instanceof ApiException) {
    return err.getResponse();
  }
  if (
    err &&
    typeof err === 'object' &&
    'getResponse' in err &&
    typeof (err as { getResponse: () => unknown }).getResponse === 'function'
  ) {
    return (err as { getResponse: () => unknown }).getResponse();
  }
  return null;
}
