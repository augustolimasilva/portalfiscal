import { describe, expect, it } from 'vitest';

import { buildClassificationCacheHash, normalizeText } from './cache-key';

describe('normalizeText / cache key', () => {
  it('remove acentos, pontuação, lote/série e espaços duplicados', () => {
    expect(normalizeText('Cerveja  Pilsen, Lote 998877!!')).toBe(
      'cerveja pilsen',
    );
  });

  it('muda o hash quando fiscalRuleVersionId muda', () => {
    const base = {
      ncm: '22030000',
      xProd: 'Cerveja Pilsen',
      cfop: '5102',
      fiscalRuleVersionId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    };
    const a = buildClassificationCacheHash(base);
    const b = buildClassificationCacheHash({
      ...base,
      fiscalRuleVersionId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    });
    expect(a).toHaveLength(64);
    expect(a).not.toBe(b);
  });
});
