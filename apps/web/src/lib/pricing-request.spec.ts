import { describe, expect, it } from 'vitest';

import { simulatePricing2027 } from '../../../api/src/modules/pricing/pricing-calculator';
import { toCsv } from '../../../api/src/modules/pricing/pricing-export';

import { buildPricingSimulateRequest } from './pricing-request';
import { percentUiToApiFraction } from './rate-units';

const lucroRealUi = {
  pAtual: '100',
  tPcPct: '9.25',
  tIcmsPct: '18',
  cCompraBruto: '50',
  credAtualPct: '27.25',
  cf: '16.375',
  mAlvo: '20',
};

const lucroPresumidoUi = {
  pAtual: '100',
  tPcPct: '3.65',
  tIcmsPct: '18',
  cCompraBruto: '60',
  credAtualPct: '18',
  cf: '10',
  mAlvo: '19.15',
};

describe('buildPricingSimulateRequest — unidade UI → API', () => {
  it('monta payload com IBS 0,1% como 0.001 (não 0.1)', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Real',
      rateProfile: 'STANDARD',
      ...lucroRealUi,
      tCbs2027Pct: '10.4',
      tIbs2027Pct: '0.1',
    });

    const item = body.items[0]!;
    expect(item.tIbs2027).toBe('0.001');
    expect(item.tCbs2027).toBe('0.104');
    expect(item.tPc).toBe('0.0925');
    expect(item.tIcms).toBe('0.18');
    expect(item.credAtualPct).toBe('0.2725');
  });

  it('Lucro Real 8,8% / 0,1% → P_final 95,19 a partir do payload da tela', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Real',
      rateProfile: 'CUSTOM',
      ...lucroRealUi,
      tCbs2027Pct: '8.8',
      tIbs2027Pct: '0.1',
    });
    const item = body.items[0]!;
    expect(item.tCbs2027).toBe('0.088');
    expect(item.tIbs2027).toBe('0.001');

    const result = simulatePricing2027({
      pAtual: item.pAtual,
      tPc: item.tPc,
      tIcms: item.tIcms,
      cCompraBruto: item.cCompraBruto,
      credAtualPct: item.credAtualPct,
      cf: item.cf,
      mAlvo: item.mAlvo,
      tCbs2027: item.tCbs2027!,
      tIbs2027: item.tIbs2027!,
    });

    expect(result.pBase2027).toBe('88.72');
    expect(result.cbs2027).toBe('6.40');
    expect(result.ibs2027).toBe('0.07');
    expect(result.pFinal2027).toBe('95.19');
    expect(result.variacaoPrecoPct).toBe('-4.81');
  });

  it('Lucro Real oficial 10,4% / 0,1% → P_final 96,36', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Real',
      rateProfile: 'STANDARD',
      ...lucroRealUi,
      tCbs2027Pct: '10.4',
      tIbs2027Pct: '0.1',
    });
    const item = body.items[0]!;
    const result = simulatePricing2027({
      pAtual: item.pAtual,
      tPc: item.tPc,
      tIcms: item.tIcms,
      cCompraBruto: item.cCompraBruto,
      credAtualPct: item.credAtualPct,
      cf: item.cf,
      mAlvo: item.mAlvo,
      tCbs2027: item.tCbs2027!,
      tIbs2027: item.tIbs2027!,
    });
    expect(result.pFinal2027).toBe('96.36');
    expect(result.ibs2027).toBe('0.07');
    expect(result.keepPrice.margemResultante).toBe('22.75');
  });

  it('redução 60% (4,16% / 0,04%) → P_final 91,78', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Real',
      rateProfile: 'REDUCTION_60',
      ...lucroRealUi,
      tCbs2027Pct: '4.16',
      tIbs2027Pct: '0.04',
    });
    const item = body.items[0]!;
    expect(item.tCbs2027).toBe('0.0416');
    expect(item.tIbs2027).toBe('0.0004');
    const result = simulatePricing2027({
      pAtual: item.pAtual,
      tPc: item.tPc,
      tIcms: item.tIcms,
      cCompraBruto: item.cCompraBruto,
      credAtualPct: item.credAtualPct,
      cf: item.cf,
      mAlvo: item.mAlvo,
      tCbs2027: item.tCbs2027!,
      tIbs2027: item.tIbs2027!,
    });
    expect(result.pFinal2027).toBe('91.78');
  });

  it('Lucro Presumido 10,4% / 0,1% → P_final 103,78', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Presumido',
      rateProfile: 'STANDARD',
      ...lucroPresumidoUi,
      tCbs2027Pct: '10.4',
      tIbs2027Pct: '0.1',
    });
    const item = body.items[0]!;
    const result = simulatePricing2027({
      pAtual: item.pAtual,
      tPc: item.tPc,
      tIcms: item.tIcms,
      cCompraBruto: item.cCompraBruto,
      credAtualPct: item.credAtualPct,
      cf: item.cf,
      mAlvo: item.mAlvo,
      tCbs2027: item.tCbs2027!,
      tIbs2027: item.tIbs2027!,
    });
    expect(result.pFinal2027).toBe('103.78');
  });

  it('CSV/XLSX herdam IBS e P_final corretos do payload da tela', () => {
    const body = buildPricingSimulateRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      title: 'Precificação 2027 · Lucro Real',
      rateProfile: 'CUSTOM',
      ...lucroRealUi,
      tCbs2027Pct: '8.8',
      tIbs2027Pct: '0.1',
      codigoProduto: 'SKU-DEMO',
      descricao: 'Simulação Lucro Real',
    });
    const item = body.items[0]!;
    const result = simulatePricing2027({
      pAtual: item.pAtual,
      tPc: item.tPc,
      tIcms: item.tIcms,
      cCompraBruto: item.cCompraBruto,
      credAtualPct: item.credAtualPct,
      cf: item.cf,
      mAlvo: item.mAlvo,
      tCbs2027: item.tCbs2027!,
      tIbs2027: item.tIbs2027!,
    });

    const csv = toCsv([
      {
        cnpj: '12345678000199',
        codigo_produto: item.codigoProduto ?? '',
        descricao: item.descricao ?? '',
        ncm: '',
        cclasstrib: '',
        preco_atual_brl: item.pAtual,
        tributos_atuais_por_dentro_pct: result.tributosAtuaisPorDentroPct,
        custo_liquido_brl: result.cLiqAtual,
        despesa_fixa_brl: result.cf,
        margem_alvo_brl: result.mAlvo,
        preco_base_2027_brl: result.pBase2027,
        cbs_2027_brl: result.cbs2027,
        ibs_2027_brl: result.ibs2027,
        preco_final_2027_brl: result.pFinal2027,
        variacao_preco_pct: result.variacaoPrecoPct,
        versao_regra_fiscal: 'v-test',
        status_aprovacao_crc: 'PENDENTE',
      },
    ]);

    expect(csv).toContain('0.07');
    expect(csv).toContain('95.19');
    expect(percentUiToApiFraction('0.1')).not.toBe('0.1');
  });
});
