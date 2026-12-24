import { describe, expect, it } from 'vitest';

import { compareSimplesVsRegular } from '../../../api/src/modules/simples-sim/simples-calculator';

import { buildSimplesCompareRequest } from './simples-request';

describe('buildSimplesCompareRequest — unidade UI → API', () => {
  it('converte tIbsRegular 0,1% → 0.001 e mantém premissas SN em percentual', () => {
    const body = buildSimplesCompareRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '100000',
        comprasComCreditoBrl: '85000',
        outrosCustosBrl: '5000',
        aliquotaEfetivaDasPct: '7.30',
        pCbsSnPct: '2.20',
        pIbsSnPct: '0.03',
        percentualClientesB2bPct: '100',
        tCbsRegularPct: '10.4',
        tIbsRegularPct: '0.1',
      },
    });

    expect(body.premises.tIbsRegular).toBe('0.001');
    expect(body.premises.tCbsRegular).toBe('0.104');
    expect(body.premises.pIbsSn).toBe('0.03');
    expect(body.premises.pCbsSn).toBe('2.20');
    expect(body.premises.aliquotaEfetivaDas).toBe('7.30');
  });

  it('cenário 1 B2B 100% → crédito B2B regular 9502,26 a partir do payload da tela', () => {
    const body = buildSimplesCompareRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '100000',
        comprasComCreditoBrl: '85000',
        outrosCustosBrl: '5000',
        aliquotaEfetivaDasPct: '7.30',
        pCbsSnPct: '2.20',
        pIbsSnPct: '0.03',
        percentualClientesB2bPct: '100',
        tCbsRegularPct: '10.4',
        tIbsRegularPct: '0.1',
      },
    });

    const result = compareSimplesVsRegular({
      faturamentoBrl: body.premises.faturamentoBrl,
      comprasComCreditoBrl: body.premises.comprasComCreditoBrl,
      outrosCustosBrl: body.premises.outrosCustosBrl,
      aliquotaEfetivaDas: body.premises.aliquotaEfetivaDas,
      pCbsSn: body.premises.pCbsSn,
      pIbsSn: body.premises.pIbsSn,
      percentualClientesB2b: body.premises.percentualClientesB2b,
      tCbsRegular: body.premises.tCbsRegular,
      tIbsRegular: body.premises.tIbsRegular,
    });

    expect(result.regular.creditoB2bBrl).toBe('9502.26');
    expect(result.regular.custoB2bBrl).toBe('90497.74');
    expect(result.regular.deltaResultadoBrl).toBe('655.00');
  });

  it('cenário 2 serviços 30% B2B → crédito B2B regular 2850,68', () => {
    const body = buildSimplesCompareRequest({
      clientId: '11111111-1111-1111-1111-111111111111',
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '100000',
        comprasComCreditoBrl: '10000',
        outrosCustosBrl: '40000',
        aliquotaEfetivaDasPct: '11.50',
        pCbsSnPct: '3.20',
        pIbsSnPct: '0.04',
        percentualClientesB2bPct: '30',
        tCbsRegularPct: '10.4',
        tIbsRegularPct: '0.1',
      },
    });

    const result = compareSimplesVsRegular({
      faturamentoBrl: body.premises.faturamentoBrl,
      comprasComCreditoBrl: body.premises.comprasComCreditoBrl,
      outrosCustosBrl: body.premises.outrosCustosBrl,
      aliquotaEfetivaDas: body.premises.aliquotaEfetivaDas,
      pCbsSn: body.premises.pCbsSn,
      pIbsSn: body.premises.pIbsSn,
      percentualClientesB2b: body.premises.percentualClientesB2b,
      tCbsRegular: body.premises.tCbsRegular,
      tIbsRegular: body.premises.tIbsRegular,
    });

    expect(result.regular.creditoB2bBrl).toBe('2850.68');
    expect(result.regular.custoB2bBrl).toBe('27149.32');
  });
});
