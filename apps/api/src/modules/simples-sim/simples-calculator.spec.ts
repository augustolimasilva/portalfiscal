import { describe, expect, it } from 'vitest';

import { MockFiscalEngineAdapter } from '../fiscal-engine/adapters/mock-fiscal-engine.adapter';
import { compareSimplesVsRegular } from './simples-calculator';

const scenario1 = {
  faturamentoBrl: '100000',
  comprasComCreditoBrl: '85000',
  outrosCustosBrl: '5000',
  aliquotaEfetivaDas: '7.30',
  pCbsSn: '2.20',
  pIbsSn: '0.03',
  percentualClientesB2b: '100',
};

const scenario2 = {
  faturamentoBrl: '100000',
  comprasComCreditoBrl: '10000',
  outrosCustosBrl: '40000',
  aliquotaEfetivaDas: '11.50',
  pCbsSn: '3.20',
  pIbsSn: '0.04',
  percentualClientesB2b: '30',
};

describe('compareSimplesVsRegular — casos fechados CBS 10.4% + IBS 0.1%', () => {
  it('cenário 1 B2B 100% favorece o Regime Regular', () => {
    const result = compareSimplesVsRegular(scenario1);
    expect(result.simples.resultadoBrl).toBe('2700.00');
    expect(result.simples.custoB2bBrl).toBe('97770.00');
    expect(result.regular.resultadoBrl).toBe('3355.00');
    expect(result.regular.deltaResultadoBrl).toBe('655.00');
    expect(result.regular.creditoB2bBrl).toBe('9502.26');
    expect(result.regular.custoB2bBrl).toBe('90497.74');
    expect(result.regular.deltaCustoB2bBrl).toBe('-7272.26');
  });

  it('cenário 2 serviços 30% B2B favorece o Simples Integral', () => {
    const result = compareSimplesVsRegular(scenario2);
    expect(result.simples.resultadoBrl).toBe('38500.00');
    expect(result.regular.resultadoBrl).toBe('32290.00');
    expect(result.regular.deltaResultadoBrl).toBe('-6210.00');
    expect(result.regular.creditoB2bBrl).toBe('2850.68');
    expect(result.regular.custoB2bBrl).toBe('27149.32');
  });
});

describe('MockFiscalEngineAdapter — Simples Nacional', () => {
  it('produz os valores fechados do cenário 1 no lado Simples', async () => {
    const mock = new MockFiscalEngineAdapter();
    const simples = await mock.calculateSimplesNacional({
      ...scenario1,
      referenceYear: 2027,
    });
    expect(simples.resultadoBrl).toBe('2700.00');
    expect(simples.custoB2bBrl).toBe('97770.00');

    const regular = await mock.calculateRegimeGeral(
      [
        {
          ncm: '22030000',
          cfop: '5102',
          baseCalculoBrl: '100000',
          hasIbscbsGroup: true,
        },
        {
          ncm: '22030000',
          cfop: '1102',
          baseCalculoBrl: '85000',
          hasIbscbsGroup: true,
        },
      ],
      { referenceYear: 2027 },
    );
    expect(regular.items[0]?.calcCbsRate).toBe('0.1040');
    expect(regular.items[0]?.calcIbsRate).toBe('0.0010');
    expect(regular.items[0]?.calcCbsBrl).toBe('10400.00');
    expect(regular.items[0]?.calcIbsBrl).toBe('100.00');
    expect(regular.items[1]?.calcCbsBrl).toBe('8840.00');
    expect(regular.items[1]?.calcIbsBrl).toBe('85.00');
  });
});
