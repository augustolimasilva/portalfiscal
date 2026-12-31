import { describe, expect, it } from 'vitest';

import { batchSourceDisplay, batchSourceLabel } from './batch-source-ui';

describe('batchSourceLabel', () => {
  it('mapeia todas as origens oficiais', () => {
    expect(batchSourceLabel('UPLOAD_ZIP')).toBe('Envio de arquivo ZIP');
    expect(batchSourceLabel('UPLOAD_XML')).toBe('Envio de XML avulso');
    expect(batchSourceLabel('SIEG')).toBe('Captura automática SIEG');
    expect(batchSourceLabel('QIVE')).toBe('Captura automática Qive');
    expect(batchSourceLabel('FOCUS_NFE')).toBe(
      'Captura automática Focus NFe',
    );
    expect(batchSourceLabel('NUVEM_FISCAL')).toBe(
      'Captura automática Nuvem Fiscal',
    );
    expect(batchSourceLabel('PUBLIC_API')).toBe('Envio pela API pública');
  });

  it('trata nulo, vazio e desconhecido', () => {
    expect(batchSourceLabel(null)).toBe('Origem não informada');
    expect(batchSourceLabel('')).toBe('Origem não informada');
    expect(batchSourceLabel('XYZ')).toBe('Origem não informada');
    expect(batchSourceDisplay(undefined)).toBe('Origem: Origem não informada');
  });
});
