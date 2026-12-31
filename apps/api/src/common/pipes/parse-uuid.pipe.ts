import { HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';

import { ApiException } from '../errors/api.exception';

/** ParseUUIDPipe com envelope padrão e mensagem em português. */
export function createUuidParamPipe(): ParseUUIDPipe {
  return new ParseUUIDPipe({
    exceptionFactory: () =>
      new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Identificador inválido: informe um UUID válido',
        HttpStatus.BAD_REQUEST,
      ),
  });
}

export const UuidParamPipe = createUuidParamPipe();
