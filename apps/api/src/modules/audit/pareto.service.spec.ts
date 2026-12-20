import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';

import {
  buildTop80PercentClients,
  computeSemaphore,
} from './pareto.service';

describe('computeSemaphore', () => {
  it('RED quando há CRITICAL/HIGH', () => {
    expect(
      computeSemaphore({
        hasCriticalOrHigh: true,
        hasMedium: false,
        sumRiskBrl: new Decimal('0'),
        inPareto80WithRisk: false,
      }),
    ).toBe('RED');
  });

  it('RED quando SUM(riskBrl) >= 1000', () => {
    expect(
      computeSemaphore({
        hasCriticalOrHigh: false,
        hasMedium: false,
        sumRiskBrl: new Decimal('1000.00'),
        inPareto80WithRisk: false,
      }),
    ).toBe('RED');
  });

  it('RED na faixa Pareto 80% com risco > 0', () => {
    expect(
      computeSemaphore({
        hasCriticalOrHigh: false,
        hasMedium: false,
        sumRiskBrl: new Decimal('10.00'),
        inPareto80WithRisk: true,
      }),
    ).toBe('RED');
  });

  it('AMBER com MEDIUM ou risco entre 0 e 1000', () => {
    expect(
      computeSemaphore({
        hasCriticalOrHigh: false,
        hasMedium: true,
        sumRiskBrl: new Decimal('0'),
        inPareto80WithRisk: false,
      }),
    ).toBe('AMBER');
    expect(
      computeSemaphore({
        hasCriticalOrHigh: false,
        hasMedium: false,
        sumRiskBrl: new Decimal('50.00'),
        inPareto80WithRisk: false,
      }),
    ).toBe('AMBER');
  });

  it('GREEN com risco zero e sem MEDIUM/HIGH/CRITICAL', () => {
    expect(
      computeSemaphore({
        hasCriticalOrHigh: false,
        hasMedium: false,
        sumRiskBrl: new Decimal('0.00'),
        inPareto80WithRisk: false,
      }),
    ).toBe('GREEN');
  });
});

describe('Pareto summary GREEN explícito (risco 0.00)', () => {
  it('contrato: risco 0.00 exige ao menos uma linha com semaphore GREEN', () => {
    const totalRiskBrl = new Decimal('0.00');
    const top80PercentClients = totalRiskBrl.isZero()
      ? [
          {
            clientId: 'client-green',
            cnpj: '12345678000199',
            razaoSocial: 'Empresa Verde LTDA',
            riskBrl: '0.00',
            cumulativeRiskPercent: 0,
            semaphore: computeSemaphore({
              hasCriticalOrHigh: false,
              hasMedium: false,
              sumRiskBrl: new Decimal('0.00'),
              inPareto80WithRisk: false,
            }),
            openFindingsCount: 0,
          },
        ]
      : [];

    expect(totalRiskBrl.toFixed(2)).toBe('0.00');
    expect(top80PercentClients).toHaveLength(1);
    expect(top80PercentClients[0]?.semaphore).toBe('GREEN');
    expect(top80PercentClients[0]?.riskBrl).toBe('0.00');
  });

  it('contrato: risco > 0.00 mantém ranking Pareto sem forçar GREEN sintético', () => {
    const totalRiskBrl = new Decimal('1500.00');
    const ranked = [
      {
        riskBrl: new Decimal('1200.00'),
        hasCriticalOrHigh: true,
        hasMedium: false,
      },
      {
        riskBrl: new Decimal('300.00'),
        hasCriticalOrHigh: false,
        hasMedium: true,
      },
    ];

    let cumulative = new Decimal(0);
    const top80PercentClients = [];
    for (const row of ranked) {
      cumulative = cumulative.plus(row.riskBrl);
      const cumulativeRiskPercent = Number(
        cumulative.div(totalRiskBrl).mul(100).toDecimalPlaces(2).toString(),
      );
      const inPareto80 =
        cumulativeRiskPercent <= 80 && row.riskBrl.gt(0);
      top80PercentClients.push({
        riskBrl: row.riskBrl.toFixed(2),
        cumulativeRiskPercent,
        semaphore: computeSemaphore({
          hasCriticalOrHigh: row.hasCriticalOrHigh,
          hasMedium: row.hasMedium,
          sumRiskBrl: row.riskBrl,
          inPareto80WithRisk: inPareto80,
        }),
      });
      if (cumulativeRiskPercent >= 80) break;
    }

    expect(top80PercentClients[0]?.semaphore).toBe('RED');
    expect(top80PercentClients.some((r) => r.semaphore === 'GREEN')).toBe(
      false,
    );
  });

  it('B5: CRITICAL com riskBrl 0.00 permanece RED com openFindingsCount 1', () => {
    const rows = buildTop80PercentClients({
      ranked: [
        {
          clientId: 'client-critical',
          cnpj: '12345678000199',
          razaoSocial: 'Empresa Critica LTDA',
          riskBrl: new Decimal('0.00'),
          openFindingsCount: 1,
          hasCriticalOrHigh: true,
          hasMedium: false,
        },
      ],
      totalRisk: new Decimal('0.00'),
      greenFallbackClients: [
        {
          id: 'client-critical',
          cnpj: '12345678000199',
          razaoSocial: 'Empresa Critica LTDA',
        },
      ],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.semaphore).toBe('RED');
    expect(rows[0]?.openFindingsCount).toBe(1);
    expect(rows[0]?.riskBrl).toBe('0.00');
  });

  it('B5: estabelecimento sem achados ativos continua GREEN', () => {
    const rows = buildTop80PercentClients({
      ranked: [],
      totalRisk: new Decimal('0.00'),
      greenFallbackClients: [
        {
          id: 'client-green',
          cnpj: '12345678000199',
          razaoSocial: 'Empresa Verde LTDA',
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.semaphore).toBe('GREEN');
    expect(rows[0]?.openFindingsCount).toBe(0);
  });
});
