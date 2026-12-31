import { describe, expect, it } from 'vitest';

import { resolveReactivationStatus } from './admin-tenant-status';

describe('resolveReactivationStatus', () => {
  it('deriva destino da assinatura mais recente', () => {
    expect(resolveReactivationStatus({ status: 'ACTIVE' })).toBe('ACTIVE');
    expect(resolveReactivationStatus({ status: 'OVERDUE' })).toBe('PAST_DUE');
    expect(resolveReactivationStatus({ status: 'CANCELED' })).toBe('CANCELED');
    expect(resolveReactivationStatus({ status: 'TRIAL' })).toBe('TRIAL');
    expect(resolveReactivationStatus(null)).toBe('TRIAL');
  });
});
