import { PipeTransform } from '@nestjs/common';
import type { ZodTypeAny } from 'zod';

import { ApiException } from '../errors/api.exception';
import { translateZodIssueMessage } from '../validation/zod-pt';

export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodTypeAny) {}

  transform(value: unknown): unknown {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      throw ApiException.validation('Dados de entrada inválidos', {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: translateZodIssueMessage(issue.message),
        })),
      });
    }
    return parsed.data;
  }
}
