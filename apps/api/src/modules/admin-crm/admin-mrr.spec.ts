import { describe, expect, it } from 'vitest';

import { computeMrrCents } from './admin-mrr';

describe('computeMrrCents', () => {
  const base = new Date('2026-12-01T00:00:00.000Z');

  it('soma assinaturas ACTIVE (tenant SUSPENDED com ACTIVE entra no MRR)', () => {
    const mrr = computeMrrCents([
      {
        tenantId: 't1',
        subscriptionStatus: 'ACTIVE',
        priceCents: 9900,
        createdAt: base,
      },
      {
        tenantId: 't2',
        subscriptionStatus: 'TRIAL',
        priceCents: 19900,
        createdAt: base,
      },
      {
        tenantId: 't3',
        subscriptionStatus: 'OVERDUE',
        priceCents: 29900,
        createdAt: base,
      },
      {
        tenantId: 't4',
        subscriptionStatus: 'CANCELED',
        priceCents: 39900,
        createdAt: base,
      },
      {
        tenantId: 't5',
        subscriptionStatus: 'ACTIVE',
        priceCents: 49900,
        createdAt: base,
      },
    ]);
    // t1 + t5 (SUSPENDED+ACTIVE conta; status do tenant não entra na fórmula)
    expect(mrr).toBe(9900 + 49900);
  });

  it('retorna 0 sem assinaturas ACTIVE', () => {
    expect(computeMrrCents([])).toBe(0);
  });

  it('conta no máximo uma ACTIVE por tenant (a mais recente)', () => {
    const mrr = computeMrrCents([
      {
        tenantId: 't1',
        subscriptionStatus: 'ACTIVE',
        priceCents: 1000,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        tenantId: 't1',
        subscriptionStatus: 'ACTIVE',
        priceCents: 5000,
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
      },
    ]);
    expect(mrr).toBe(5000);
  });
});
