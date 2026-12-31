import { describe, expect, it } from 'vitest';

import {
  countSemaphores,
  isInPareto80Band,
  semaphoreLabel,
  sortFindingsByRiskDesc,
} from './pareto-ui';

describe('pareto-ui (#21)', () => {
  it('conta semáforos RED/AMBER/GREEN', () => {
    expect(
      countSemaphores([
        { semaphore: 'RED' },
        { semaphore: 'RED' },
        { semaphore: 'AMBER' },
        { semaphore: 'GREEN' },
      ]),
    ).toEqual({ RED: 2, AMBER: 1, GREEN: 1 });
  });

  it('rotula semáforo em português (status, não risco)', () => {
    expect(semaphoreLabel('RED')).toBe('Crítico');
    expect(semaphoreLabel('AMBER')).toBe('Atenção');
    expect(semaphoreLabel('GREEN')).toBe('Conforme');
  });

  it('identifica faixa 80%', () => {
    expect(
      isInPareto80Band({ cumulativeRiskPercent: 42.5, riskBrl: '1000.00' }),
    ).toBe(true);
    expect(
      isInPareto80Band({ cumulativeRiskPercent: 80, riskBrl: '10.00' }),
    ).toBe(true);
    expect(
      isInPareto80Band({ cumulativeRiskPercent: 81, riskBrl: '10.00' }),
    ).toBe(false);
    expect(
      isInPareto80Band({ cumulativeRiskPercent: 10, riskBrl: '0.00' }),
    ).toBe(false);
  });

  it('ordena achados por riskBrl DESC', () => {
    const sorted = sortFindingsByRiskDesc([
      { id: 'a', riskBrl: '10.00' },
      { id: 'b', riskBrl: '500.50' },
      { id: 'c', riskBrl: '90.00' },
    ]);
    expect(sorted.map((row) => row.id)).toEqual(['b', 'c', 'a']);
  });
});
