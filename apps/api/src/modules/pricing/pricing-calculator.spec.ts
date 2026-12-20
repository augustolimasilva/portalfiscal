import { describe, expect, it } from 'vitest';

import { simulatePricing2027 } from './pricing-calculator';
import { PRICING_EXPORT_COLUMNS, toCsv } from './pricing-export';

const lucroReal = {
  pAtual: '100',
  tPc: '0.0925',
  tIcms: '0.18',
  cCompraBruto: '50',
  credAtualPct: '0.2725',
  cf: '16.375',
  mAlvo: '20',
};

const lucroPresumido = {
  pAtual: '100',
  tPc: '0.0365',
  tIcms: '0.18',
  cCompraBruto: '60',
  credAtualPct: '0.18',
  cf: '10',
  mAlvo: '19.15',
};

describe('simulatePricing2027 — casos fechados', () => {
  it('Lucro Real com CBS 8.8% / IBS 0.1% reproduz o exemplo da documentação', () => {
    const result = simulatePricing2027({
      ...lucroReal,
      tCbs2027: '0.088',
      tIbs2027: '0.001',
    });
    expect(result.rlAtual).toBe('72.75');
    expect(result.cLiqAtual).toBe('36.38');
    expect(result.mAlvo).toBe('20.00');
    expect(result.pBase2027).toBe('88.72');
    expect(result.cbs2027).toBe('6.40');
    expect(result.ibs2027).toBe('0.07');
    expect(result.pFinal2027).toBe('95.19');
    expect(result.variacaoPrecoPct).toBe('-4.81');
    expect(result.margemPreservada).toBe('20.00');
  });

  it('Lucro Real com alíquotas oficiais 10.4% / 0.1% e cenário manter preço', () => {
    const result = simulatePricing2027({
      ...lucroReal,
      tCbs2027: '0.104',
      tIbs2027: '0.001',
    });
    expect(result.pBase2027).toBe('88.72');
    expect(result.cbs2027).toBe('7.57');
    expect(result.ibs2027).toBe('0.07');
    expect(result.pFinal2027).toBe('96.36');
    expect(result.variacaoPrecoPct).toBe('-3.64');
    expect(result.keepPrice.margemResultante).toBe('22.75');
  });

  it('Lucro Real com redução de 60% (4.16% / 0.04%)', () => {
    const result = simulatePricing2027({
      ...lucroReal,
      tCbs2027: '0.0416',
      tIbs2027: '0.0004',
    });
    expect(result.pFinal2027).toBe('91.78');
    expect(result.variacaoPrecoPct).toBe('-8.22');
  });

  it('Lucro Presumido com alíquotas oficiais 10.4% / 0.1%', () => {
    const result = simulatePricing2027({
      ...lucroPresumido,
      tCbs2027: '0.104',
      tIbs2027: '0.001',
    });
    expect(result.pBase2027).toBe('95.55');
    expect(result.cbs2027).toBe('8.15');
    expect(result.ibs2027).toBe('0.08');
    expect(result.pFinal2027).toBe('103.78');
    expect(result.variacaoPrecoPct).toBe('3.78');
    expect(result.keepPrice.margemResultante).toBe('16.30');
  });
});

describe('exportação ERP', () => {
  it('CSV usa as 17 colunas na ordem especificada', () => {
    expect([...PRICING_EXPORT_COLUMNS]).toEqual([
      'cnpj',
      'codigo_produto',
      'descricao',
      'ncm',
      'cclasstrib',
      'preco_atual_brl',
      'tributos_atuais_por_dentro_pct',
      'custo_liquido_brl',
      'despesa_fixa_brl',
      'margem_alvo_brl',
      'preco_base_2027_brl',
      'cbs_2027_brl',
      'ibs_2027_brl',
      'preco_final_2027_brl',
      'variacao_preco_pct',
      'versao_regra_fiscal',
      'status_aprovacao_crc',
    ]);
    const csv = toCsv([
      {
        cnpj: '123',
        codigo_produto: 'A1',
        descricao: 'Item',
        ncm: '22030000',
        cclasstrib: '000001',
        preco_atual_brl: '100.00',
        tributos_atuais_por_dentro_pct: '27.25',
        custo_liquido_brl: '36.38',
        despesa_fixa_brl: '16.38',
        margem_alvo_brl: '20.00',
        preco_base_2027_brl: '88.72',
        cbs_2027_brl: '7.57',
        ibs_2027_brl: '0.07',
        preco_final_2027_brl: '96.36',
        variacao_preco_pct: '-3.64',
        versao_regra_fiscal: 'v1',
        status_aprovacao_crc: 'PENDENTE',
      },
    ]);
    expect(csv.split('\n')[0]).toBe(PRICING_EXPORT_COLUMNS.join(';'));
  });
});
