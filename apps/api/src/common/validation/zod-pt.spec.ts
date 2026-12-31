import { describe, expect, it } from 'vitest';

import { translateZodIssueMessage } from './zod-pt';

describe('translateZodIssueMessage', () => {
  it('traduz mensagens padrão do Zod para português', () => {
    expect(translateZodIssueMessage('Required')).toBe('Campo obrigatório');
    expect(
      translateZodIssueMessage(
        "Invalid enum value. Expected 'a' | 'b', received 'c'",
      ),
    ).toBe('Valor inválido para o enumerado');
    expect(
      translateZodIssueMessage(
        "Unrecognized key(s) in object: 'rateLimitRpm'",
      ),
    ).toBe("Campo(s) não permitido(s): rateLimitRpm");
    expect(
      translateZodIssueMessage('String must contain at least 1 character(s)'),
    ).toBe('Informe ao menos 1 caractere');
    expect(
      translateZodIssueMessage('Array must contain at least 1 element(s)'),
    ).toBe('Informe ao menos 1 item');
  });

  it('preserva mensagens já em português', () => {
    expect(translateZodIssueMessage('CNPJ deve conter 14 dígitos')).toBe(
      'CNPJ deve conter 14 dígitos',
    );
  });
});
