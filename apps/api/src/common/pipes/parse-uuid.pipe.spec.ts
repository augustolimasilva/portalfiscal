import { describe, expect, it } from 'vitest';

import { ApiException } from '../errors/api.exception';
import { createUuidParamPipe } from './parse-uuid.pipe';

describe('UuidParamPipe', () => {
  const pipe = createUuidParamPipe();

  it('aceita UUID válido', async () => {
    const value = await pipe.transform(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      { type: 'param', data: 'id' },
    );
    expect(value).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });

  it('rejeita id malformado com mensagem em português e envelope ApiException', async () => {
    try {
      await pipe.transform('not-a-uuid', { type: 'param', data: 'id' });
      expect.unreachable('deveria rejeitar UUID inválido');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe('VALIDATION_FAILED');
      expect((error as ApiException).message).toMatch(/UUID válido/i);
      expect((error as ApiException).message).not.toMatch(/Validation failed/i);
    }
  });
});
