import { describe, expect, it } from 'vitest';

import {
  containsRawPii,
  stripPiiFromText,
  stripPiiFromUnknown,
} from './pii-stripper';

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

  it('B1: preserva NCM de 8 dígitos e campos fiscais estruturais', () => {
    const payload = {
      ncm: '22021000',
      cfop: '5102',
      cst: '000',
      cclasstrib: '000001',
      xProd: 'Refrigerante lata',
    };
    const stripped = stripPiiFromUnknown(payload) as typeof payload;
    expect(stripped.ncm).toBe('22021000');
    expect(stripped.cfop).toBe('5102');
    expect(stripped.cst).toBe('000');
    expect(stripped.cclasstrib).toBe('000001');
    expect(JSON.stringify(stripped)).toContain('22021000');
    expect(stripPiiFromText('{"ncm":"22021000"}')).toContain('22021000');
    expect(stripPiiFromText('{"ncm":"22021000"}')).not.toContain('[ENDERECO]');
  });

  it('B1: mascara CEP com hífen ou prefixo explícito', () => {
    expect(stripPiiFromText('CEP 01310100')).toContain('[ENDERECO]');
    expect(stripPiiFromText('entrega 01310-100')).toContain('[ENDERECO]');
    expect(stripPiiFromText('entrega 01310-100')).not.toContain('01310-100');
  });

  it('B1: STREET_RE não engole texto após |', () => {
    const stripped = stripPiiFromText(
      'Rua das Flores 100 | NCM 22021000 CFOP 5102',
    );
    expect(stripped).toContain('[ENDERECO]');
    expect(stripped).toContain('NCM 22021000');
    expect(stripped).toContain('CFOP 5102');
    expect(stripped).not.toContain('Rua das Flores 100');
  });

  it('B1: mascara razão social com sufixo empresarial sem contexto', () => {
    for (const name of [
      'Padaria Central LTDA',
      'Metalurgica Sul S/A',
      'Comercio Norte S.A.',
      'Servicos MEI',
      'Logistica EIRELI',
      'Atacado EPP',
    ]) {
      const stripped = stripPiiFromText(`Produto da ${name}`);
      expect(stripped).toContain('[RAZAO_SOCIAL]');
      expect(stripped).not.toContain(name);
    }
  });
});
