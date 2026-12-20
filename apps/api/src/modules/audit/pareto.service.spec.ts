import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';

import { computeSemaphore } from './pareto.service';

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
