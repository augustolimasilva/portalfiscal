import { describe, expect, it } from 'vitest';

import {
  resolveTenantAccess,
  isLogoutPath,
  isOwnerBlockedExceptionPath,
  isOwnerRevokeApiKeyPath,
} from './tenant-access.policy';

describe('resolveTenantAccess', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');

  it('ACTIVE e TRIAL vigente são FULL', () => {
    expect(
      resolveTenantAccess(
        { status: 'ACTIVE', trialEndsAt: null, canceledPeriodEnd: null },
        now,
      ),
    ).toBe('FULL');
    expect(
      resolveTenantAccess(
        {
          status: 'TRIAL',
          trialEndsAt: new Date('2026-12-31T00:00:00.000Z'),
          canceledPeriodEnd: null,
        },
        now,
      ),
    ).toBe('FULL');
  });

  it('PAST_DUE e trial expirado são READ_ONLY', () => {
    expect(
      resolveTenantAccess(
        { status: 'PAST_DUE', trialEndsAt: null, canceledPeriodEnd: null },
        now,
      ),
    ).toBe('READ_ONLY');
    expect(
      resolveTenantAccess(
        {
          status: 'TRIAL',
          trialEndsAt: new Date('2026-12-01T00:00:00.000Z'),
          canceledPeriodEnd: null,
        },
        now,
      ),
    ).toBe('READ_ONLY');
  });

  it('SUSPENDED e CANCELED sem período (ou vencido) são BLOCKED', () => {
    expect(
      resolveTenantAccess(
        { status: 'SUSPENDED', trialEndsAt: null, canceledPeriodEnd: null },
        now,
      ),
    ).toBe('BLOCKED');
    expect(
      resolveTenantAccess(
        { status: 'CANCELED', trialEndsAt: null, canceledPeriodEnd: null },
        now,
      ),
    ).toBe('BLOCKED');
    expect(
      resolveTenantAccess(
        {
          status: 'CANCELED',
          trialEndsAt: null,
          canceledPeriodEnd: new Date('2026-12-01T00:00:00.000Z'),
        },
        now,
      ),
    ).toBe('BLOCKED');
  });

  it('CANCELED dentro do período pago é FULL', () => {
    expect(
      resolveTenantAccess(
        {
          status: 'CANCELED',
          trialEndsAt: null,
          canceledPeriodEnd: new Date('2026-12-31T00:00:00.000Z'),
        },
        now,
      ),
    ).toBe('FULL');
  });
});

describe('owner exception paths', () => {
  it('reconhece me, billing, checkout e logout', () => {
    expect(isOwnerBlockedExceptionPath('GET', '/api/auth/me')).toBe(true);
    expect(isOwnerBlockedExceptionPath('POST', '/api/auth/logout')).toBe(true);
    expect(isOwnerBlockedExceptionPath('GET', '/api/tenants/billing')).toBe(
      true,
    );
    expect(
      isOwnerBlockedExceptionPath('POST', '/api/tenants/billing/checkout'),
    ).toBe(true);
    expect(isOwnerBlockedExceptionPath('GET', '/api/clients')).toBe(false);
  });

  it('reconhece revoke de API Key', () => {
    expect(
      isOwnerRevokeApiKeyPath('DELETE', '/api/api-keys/abc-123'),
    ).toBe(true);
    expect(isOwnerRevokeApiKeyPath('DELETE', '/api/api-keys')).toBe(true);
    expect(isOwnerRevokeApiKeyPath('POST', '/api/api-keys')).toBe(false);
  });

  it('reconhece logout para qualquer papel (O2)', () => {
    expect(isLogoutPath('POST', '/api/auth/logout')).toBe(true);
    expect(isLogoutPath('GET', '/api/auth/logout')).toBe(false);
  });
});
