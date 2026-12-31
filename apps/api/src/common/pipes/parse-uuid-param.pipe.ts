import { Injectable, PipeTransform } from '@nestjs/common';

import { ApiException } from '../errors/api.exception';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Valida `:id` UUID antes do Prisma (evita 500 de cast no PostgreSQL).
 */
@Injectable()
export class ParseUuidParamPipe implements PipeTransform<string, string> {
  constructor(private readonly label = 'Identificador') {}

  transform(value: string): string {
    if (typeof value !== 'string' || !UUID_RE.test(value)) {
      throw ApiException.validation(
        `${this.label} inválido: esperado UUID`,
      );
    }
    return value;
  }
}
