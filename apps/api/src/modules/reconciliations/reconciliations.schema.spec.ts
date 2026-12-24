import { describe, expect, it } from 'vitest';

import { createCbsReconciliationRequestSchema } from '@saas-fiscal/shared';

const base = {
  clientId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  competence: '2026-12',
};

describe('createCbsReconciliationRequestSchema', () => {
  it('rejeita cbs.apurado não numérico (B1)', () => {
    const parsed = createCbsReconciliationRequestSchema.safeParse({
      ...base,
      payload: {
        ni: '12345678',
        pa: '12/2026',
        debitos: [{ chave: 'k1', cbs: { apurado: 'abc' } }],
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejeita cbs.apurado negativo (B2)', () => {
    const parsed = createCbsReconciliationRequestSchema.safeParse({
      ...base,
      payload: {
        ni: '12345678',
        pa: '12/2026',
        debitos: [
          { chave: 'k1', cbs: { apurado: '-10.00' } },
          { chave: 'k2', cbs: { apurado: '25.00' } },
        ],
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejeita mistura debitos+creditos (M1)', () => {
    const parsed = createCbsReconciliationRequestSchema.safeParse({
      ...base,
      payload: {
        ni: '12345678',
        pa: '12/2026',
        debitos: [{ chave: 'k1', cbs: { apurado: '10.00' } }],
        creditos: [{ chave: 'k2', cbs: { apurado: '5.00' } }],
      },
    });
    expect(parsed.success).toBe(false);
  });

  it('aceita payload válido de débitos', () => {
    const parsed = createCbsReconciliationRequestSchema.safeParse({
      ...base,
      payload: {
        ni: '12345678',
        pa: '12/2026',
        debitos: [{ chave: 'k1', cbs: { apurado: '10.00' } }],
      },
    });
    expect(parsed.success).toBe(true);
  });
});
