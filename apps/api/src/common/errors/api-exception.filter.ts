import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createErrorEnvelope, ErrorCodes } from '@saas-fiscal/shared';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';

import type { RequestWithCorrelation } from '../correlation-id.middleware';
import { translateZodIssueMessage } from '../validation/zod-pt';
import { ApiException } from './api.exception';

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
    } else if (isPayloadTooLarge(exception)) {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      code = ErrorCodes.BATCH_TOO_LARGE;
      message = 'Arquivo ou XML excede o limite de 10 MiB';
    } else if (isMalformedJson(exception)) {
      status = HttpStatus.BAD_REQUEST;
      code = ErrorCodes.VALIDATION_FAILED;
      message = 'JSON inválido no corpo da requisição';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        if (isJsonParseMessage(body)) {
          code = ErrorCodes.VALIDATION_FAILED;
          message = 'JSON inválido no corpo da requisição';
          status = HttpStatus.BAD_REQUEST;
        } else {
          message = body;
          code =
            status === HttpStatus.UNAUTHORIZED
              ? ErrorCodes.AUTH_UNAUTHORIZED
              : status === HttpStatus.FORBIDDEN
                ? ErrorCodes.AUTH_FORBIDDEN
                : status === HttpStatus.PAYLOAD_TOO_LARGE
                  ? ErrorCodes.BATCH_TOO_LARGE
                  : ErrorCodes.VALIDATION_FAILED;
          if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
            message = 'Arquivo ou XML excede o limite de 10 MiB';
          }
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

        if (isJsonParseMessage(rawMessage)) {
          status = HttpStatus.BAD_REQUEST;
          code = ErrorCodes.VALIDATION_FAILED;
          message = 'JSON inválido no corpo da requisição';
        } else if (
          status === HttpStatus.PAYLOAD_TOO_LARGE ||
          /file too large|request entity too large/i.test(rawMessage)
        ) {
          status = HttpStatus.PAYLOAD_TOO_LARGE;
          code = ErrorCodes.BATCH_TOO_LARGE;
          message = 'Arquivo ou XML excede o limite de 10 MiB';
        } else {
          if (typeof typed.code === 'string') {
            code = typed.code;
          } else {
            code =
              status === HttpStatus.UNAUTHORIZED
                ? ErrorCodes.AUTH_UNAUTHORIZED
                : status === HttpStatus.FORBIDDEN
                  ? ErrorCodes.AUTH_FORBIDDEN
                  : ErrorCodes.VALIDATION_FAILED;
          }
          if (typeof typed.message === 'string') {
            message = typed.message;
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

function isPayloadTooLarge(exception: unknown): boolean {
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

function isMalformedJson(exception: unknown): boolean {
  if (!(exception instanceof Error)) {
    return false;
  }
  if (exception instanceof SyntaxError) {
    return true;
  }
  return isJsonParseMessage(exception.message);
}

function isJsonParseMessage(message: string): boolean {
  return /JSON|Unexpected token|Expected property name|in JSON at position/i.test(
    message,
  );
}
