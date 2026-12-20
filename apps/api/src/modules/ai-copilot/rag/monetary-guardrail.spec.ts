import { describe, expect, it } from 'vitest';

import {
  extractDeterministicNumbers,
  findDivergentMoneyOrPercent,
} from './monetary-guardrail';

describe('monetary guardrail', () => {
  it('aceita R$ e % presentes na fonte determinística', () => {
    const allowed = extractDeterministicNumbers({
      totalRiskBrl: '48250.90',
      variationPct: '-4.81',
    });
    expect(
      findDivergentMoneyOrPercent(
        'Risco de R$ 48250.90 com variação de -4.81%',
        allowed,
      ),
    ).toEqual([]);
  });

  it('detecta valor inventado', () => {
    const allowed = extractDeterministicNumbers({ newPriceBrl: '95.19' });
    expect(
      findDivergentMoneyOrPercent('Novo preço R$ 10,00', allowed),
    ).toContain('R$ 10,00');
  });
});
