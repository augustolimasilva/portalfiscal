import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { createErrorEnvelope, ErrorCodes } from '@saas-fiscal/shared';
import type { Response } from 'express';
import { ZodError } from 'zod';

import type { RequestWithCorrelation } from '../correlation-id.middleware';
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
      (typeof request.id === 'string' ? request.id : 'unknown');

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
          message: issue.message,
        })),
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
        code =
          status === HttpStatus.UNAUTHORIZED
            ? ErrorCodes.AUTH_UNAUTHORIZED
            : status === HttpStatus.FORBIDDEN
              ? ErrorCodes.AUTH_FORBIDDEN
              : ErrorCodes.VALIDATION_FAILED;
      } else if (typeof body === 'object' && body !== null) {
        const typed = body as {
          code?: unknown;
          message?: unknown;
          details?: unknown;
          error?: unknown;
        };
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
