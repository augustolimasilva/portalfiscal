import { describe, expect, it } from 'vitest';

import { containsRawPii, stripPiiFromText } from './pii-stripper';

describe('PII stripping', () => {
  it('mascara CNPJ, CPF, e-mail, telefone, chave 44, endereço e razão social', () => {
    const raw = [
      'Cliente ACME Comercio LTDA CNPJ 12.345.678/0001-90',
      'CNPJ 12345678000190 CPF 123.456.789-00 CPF 12345678900',
      'email contato@acme.com.br telefone (11) 98888-7777',
      'chave 35260112345678000195550010000000011000000001',
      'endereco Rua das Flores 100 CEP 01310-100',
    ].join(' | ');

    const stripped = stripPiiFromText(raw, {
      companyNames: ['ACME Comercio LTDA'],
      addresses: ['Rua das Flores 100'],
    });

    expect(
      containsRawPii(stripped, [
        '12.345.678/0001-90',
        '12345678000190',
        '123.456.789-00',
        '12345678900',
        'contato@acme.com.br',
        '98888-7777',
        '35260112345678000195550010000000011000000001',
        'ACME Comercio LTDA',
        'Rua das Flores 100',
        '01310-100',
      ]),
    ).toBe(false);
    expect(stripped).toContain('[CNPJ]');
    expect(stripped).toContain('[CPF]');
    expect(stripped).toContain('[EMAIL]');
    expect(stripped).toContain('[CHAVE_ACESSO]');
    expect(stripped).toContain('[RAZAO_SOCIAL]');
  });
});
