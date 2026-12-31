import { describe, expect, it } from 'vitest';

import { ApiException } from '../errors/api.exception';
import { ParseUuidParamPipe } from './parse-uuid-param.pipe';

describe('ParseUuidParamPipe', () => {
  it('aceita UUID válido', () => {
    const pipe = new ParseUuidParamPipe();
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(pipe.transform(id)).toBe(id);
  });

  it('rejeita não-UUID com VALIDATION_FAILED em português', () => {
    const pipe = new ParseUuidParamPipe('Identificador do lote');
    try {
      pipe.transform('nao-e-um-uuid');
      throw new Error('deveria ter falhado');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      const ex = error as ApiException;
      expect(ex.code).toBe('VALIDATION_FAILED');
      expect(ex.message).toContain('Identificador do lote inválido');
      expect(ex.getStatus()).toBe(400);
    }
  });
});
