import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createErrorEnvelope, ErrorCodes } from '@saas-fiscal/shared';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';

import type { RequestWithCorrelation } from '../correlation-id.middleware';
import { translateZodIssueMessage } from '../validation/zod-pt';
import { ApiException } from './api.exception';

const BODY_PARSER_JSON_INVALID_MESSAGE =
  'JSON inválido no corpo da requisição';
const BODY_PARSER_TOO_LARGE_14MB_MESSAGE =
  'Corpo da requisição excede o limite de 14 MB';
const BODY_PARSER_TOO_LARGE_100KB_MESSAGE =
  'Corpo da requisição excede o limite de 100 KB';
const FILE_TOO_LARGE_MESSAGE = 'Arquivo ou XML excede o limite de 10 MiB';
const ROUTE_NOT_FOUND_MESSAGE = 'Rota não encontrada.';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelation>();

    const correlationId =
      request.correlationId ??
      (typeof request.id === 'string' && request.id.length > 0
        ? request.id
        : randomUUID());
    request.correlationId = correlationId;
    if (!response.getHeader('x-correlation-id')) {
      response.setHeader('x-correlation-id', correlationId);
    }

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: string = ErrorCodes.INTERNAL_ERROR;
    let message = 'Erro interno do servidor';
    let details: unknown;

    const bodyParserType = findBodyParserType(exception);

    if (exception instanceof ApiException) {
      status = exception.getStatus();
      code = exception.code;
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null && 'message' in body) {
        const typed = body as { message?: unknown; details?: unknown };
        message =
          typeof typed.message === 'string' ? typed.message : exception.message;
        details = typed.details ?? exception.details;
      } else {
        message = exception.message;
        details = exception.details;
      }
    } else if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      code = ErrorCodes.VALIDATION_FAILED;
      message = 'Dados de entrada inválidos';
      details = {
        issues: exception.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: translateZodIssueMessage(issue.message),
        })),
      };
    } else if (bodyParserType === 'entity.parse.failed') {
      status = HttpStatus.BAD_REQUEST;
      code = ErrorCodes.VALIDATION_FAILED;
      message = BODY_PARSER_JSON_INVALID_MESSAGE;
      this.logger.warn(
        { err: exception, correlationId },
        BODY_PARSER_JSON_INVALID_MESSAGE,
      );
    } else if (bodyParserType === 'entity.too.large') {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      code = ErrorCodes.BATCH_TOO_LARGE;
      message = resolveBodyTooLargeMessage(exception, request);
      this.logger.warn({ err: exception, correlationId }, message);
    } else if (isFilePayloadTooLarge(exception)) {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      code = ErrorCodes.BATCH_TOO_LARGE;
      message = FILE_TOO_LARGE_MESSAGE;
    } else if (isNestRouteNotFound(exception)) {
      status = HttpStatus.NOT_FOUND;
      code = ErrorCodes.NOT_FOUND;
      message = ROUTE_NOT_FOUND_MESSAGE;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
          code = ErrorCodes.BATCH_TOO_LARGE;
          message = FILE_TOO_LARGE_MESSAGE;
        } else if (status === HttpStatus.NOT_FOUND) {
          code = ErrorCodes.NOT_FOUND;
          message = isNestCannotRouteMessage(body)
            ? ROUTE_NOT_FOUND_MESSAGE
            : body;
        } else {
          message = body;
          code =
            status === HttpStatus.UNAUTHORIZED
              ? ErrorCodes.AUTH_UNAUTHORIZED
              : status === HttpStatus.FORBIDDEN
                ? ErrorCodes.AUTH_FORBIDDEN
                : ErrorCodes.VALIDATION_FAILED;
        }
      } else if (typeof body === 'object' && body !== null) {
        const typed = body as {
          code?: unknown;
          message?: unknown;
          details?: unknown;
          error?: unknown;
        };
        const rawMessage = Array.isArray(typed.message)
          ? typed.message.join('; ')
          : typeof typed.message === 'string'
            ? typed.message
            : typeof typed.error === 'string'
              ? typed.error
              : '';

        if (
          status === HttpStatus.PAYLOAD_TOO_LARGE ||
          /file too large|request entity too large/i.test(rawMessage)
        ) {
          status = HttpStatus.PAYLOAD_TOO_LARGE;
          code = ErrorCodes.BATCH_TOO_LARGE;
          message = FILE_TOO_LARGE_MESSAGE;
        } else if (
          status === HttpStatus.NOT_FOUND &&
          isNestCannotRouteMessage(rawMessage)
        ) {
          code = ErrorCodes.NOT_FOUND;
          message = ROUTE_NOT_FOUND_MESSAGE;
        } else {
          if (typeof typed.code === 'string') {
            code = typed.code;
          } else if (status === HttpStatus.NOT_FOUND) {
            code = ErrorCodes.NOT_FOUND;
          } else {
            code =
              status === HttpStatus.UNAUTHORIZED
                ? ErrorCodes.AUTH_UNAUTHORIZED
                : status === HttpStatus.FORBIDDEN
                  ? ErrorCodes.AUTH_FORBIDDEN
                  : ErrorCodes.VALIDATION_FAILED;
          }
          if (typeof typed.message === 'string') {
            message =
              status === HttpStatus.NOT_FOUND &&
              isNestCannotRouteMessage(typed.message)
                ? ROUTE_NOT_FOUND_MESSAGE
                : typed.message;
          } else if (Array.isArray(typed.message)) {
            message = 'Falha de validação';
            details = typed.message;
          } else if (typeof typed.error === 'string') {
            message = typed.error;
          }
          details = typed.details ?? details;
        }
      }
    } else if (exception instanceof Error) {
      this.logger.error(
        { err: exception, correlationId },
        'Unhandled exception',
      );
    } else {
      this.logger.error({ exception, correlationId }, 'Unknown exception');
    }

    response
      .status(status)
      .json(createErrorEnvelope({ code, message, correlationId, details }));
  }
}

function errorType(exception: unknown): string | undefined {
  if (
    typeof exception === 'object' &&
    exception !== null &&
    'type' in exception &&
    typeof (exception as { type?: unknown }).type === 'string'
  ) {
    return (exception as { type: string }).type;
  }
  return undefined;
}

/**
 * Percorre a exceção e `cause` (Nest pode embrulhar o erro do body-parser).
 */
function findBodyParserType(
  exception: unknown,
): 'entity.parse.failed' | 'entity.too.large' | undefined {
  let current: unknown = exception;
  const seen = new Set<unknown>();
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const type = errorType(current);
    if (type === 'entity.parse.failed' || type === 'entity.too.large') {
      return type;
    }
    current =
      'cause' in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return undefined;
}

function findBodyLimitKind(
  exception: unknown,
): 'public-xml' | 'default' | undefined {
  let current: unknown = exception;
  const seen = new Set<unknown>();
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    if (
      'bodyLimitKind' in current &&
      ((current as { bodyLimitKind?: unknown }).bodyLimitKind === 'public-xml' ||
        (current as { bodyLimitKind?: unknown }).bodyLimitKind === 'default')
    ) {
      return (current as { bodyLimitKind: 'public-xml' | 'default' })
        .bodyLimitKind;
    }
    current =
      'cause' in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return undefined;
}

function resolveBodyTooLargeMessage(
  exception: unknown,
  request: { method?: string; path?: string; originalUrl?: string; url?: string },
): string {
  const kind = findBodyLimitKind(exception);
  if (kind === 'public-xml') {
    return BODY_PARSER_TOO_LARGE_14MB_MESSAGE;
  }
  if (kind === 'default') {
    return BODY_PARSER_TOO_LARGE_100KB_MESSAGE;
  }
  const method = (request.method ?? 'GET').toUpperCase();
  const raw = request.path ?? request.originalUrl ?? request.url ?? '';
  const pathOnly = raw.split('?')[0] ?? '';
  if (
    method === 'POST' &&
    (pathOnly === '/api/v1/audits/xml' || pathOnly.endsWith('/api/v1/audits/xml'))
  ) {
    return BODY_PARSER_TOO_LARGE_14MB_MESSAGE;
  }
  return BODY_PARSER_TOO_LARGE_100KB_MESSAGE;
}

/** Multer / PayloadTooLargeException — limite de arquivo/XML (10 MiB). */
function isFilePayloadTooLarge(exception: unknown): boolean {
  if (exception instanceof PayloadTooLargeException) {
    return true;
  }
  if (
    exception instanceof Error &&
    'code' in exception &&
    (exception as { code?: string }).code === 'LIMIT_FILE_SIZE'
  ) {
    return true;
  }
  return false;
}

function isNestCannotRouteMessage(message: string): boolean {
  return /^Cannot (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /i.test(message);
}

function isNestRouteNotFound(exception: unknown): boolean {
  if (!(exception instanceof NotFoundException)) {
    return false;
  }
  const body = exception.getResponse();
  if (typeof body === 'string') {
    return isNestCannotRouteMessage(body);
  }
  if (typeof body === 'object' && body !== null) {
    const typed = body as { message?: unknown };
    const raw = Array.isArray(typed.message)
      ? typed.message.join('; ')
      : typeof typed.message === 'string'
        ? typed.message
        : '';
    return isNestCannotRouteMessage(raw);
  }
  return false;
}
