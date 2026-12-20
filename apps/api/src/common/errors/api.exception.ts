import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCodes, type ErrorCode } from '@saas-fiscal/shared';

export class ApiException extends HttpException {
  readonly code: ErrorCode | string;
  readonly details?: unknown;

  constructor(
    code: ErrorCode | string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    details?: unknown,
  ) {
    super({ code, message, details }, status);
    this.code = code;
    this.details = details;
  }

  static unauthorized(
    message = 'Não autenticado',
    code: ErrorCode | string = ErrorCodes.AUTH_UNAUTHORIZED,
    details?: unknown,
  ): ApiException {
    return new ApiException(code, message, HttpStatus.UNAUTHORIZED, details);
  }

  static forbidden(
    message = 'Acesso negado',
    code: ErrorCode | string = ErrorCodes.AUTH_FORBIDDEN,
    details?: unknown,
  ): ApiException {
    return new ApiException(code, message, HttpStatus.FORBIDDEN, details);
  }

  static validation(message: string, details?: unknown): ApiException {
    return new ApiException(
      ErrorCodes.VALIDATION_FAILED,
      message,
      HttpStatus.BAD_REQUEST,
      details,
    );
  }

  static badRequest(message: string, details?: unknown): ApiException {
    return ApiException.validation(message, details);
  }
}
