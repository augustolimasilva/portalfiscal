import { describe, expect, it } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';

import { ownerBlockedRedirectPath } from './redirect';

function me(partial: Partial<AuthMeResponse> = {}): AuthMeResponse {
  return {
    user: {
      id: 'u1',
      name: 'Dono',
      email: 'dono@ex.com',
      role: 'TENANT_OWNER',
      totpEnabled: false,
    },
    tenant: {
      id: 't1',
      name: 'Escritório',
      cnpj: '123',
      status: 'SUSPENDED',
      openQueueEnabled: false,
      planCode: 'starter',
      accessLevel: 'BLOCKED',
    },
    quotas: {
      clientsUsed: 0,
      clientsMax: 10,
      xmlsMonthUsed: 0,
      xmlsMonthMax: 100,
      aiCreditsUsed: 0,
      aiCreditsMax: 50,
    },
    ...partial,
  };
}

describe('ownerBlockedRedirectPath', () => {
  it('manda Dono BLOCKED para /app/plano fora das rotas liberadas', () => {
    expect(ownerBlockedRedirectPath(me(), '/app/gestao')).toBe('/app/plano');
    expect(ownerBlockedRedirectPath(me(), '/app/clientes')).toBe('/app/plano');
  });

  it('não redireciona em /app/plano e /app/api-webhooks', () => {
    expect(ownerBlockedRedirectPath(me(), '/app/plano')).toBeNull();
    expect(ownerBlockedRedirectPath(me(), '/app/api-webhooks')).toBeNull();
  });

  it('não redireciona não-dono, impersonação ou FULL', () => {
    expect(
      ownerBlockedRedirectPath(
        me({
          user: {
            id: 'u2',
            name: 'Ana',
            email: 'a@ex.com',
            role: 'FISCAL_ANALYST',
            totpEnabled: false,
          },
        }),
        '/app/clientes',
      ),
    ).toBeNull();
    expect(
      ownerBlockedRedirectPath(
        me({
          impersonation: {
            id: 'i1',
            platformUserName: 'Suporte',
            mode: 'READ_ONLY',
            expiresAt: '2099-01-01T00:00:00.000Z',
            reason: 'ticket-12345',
          },
        }),
        '/app/gestao',
      ),
    ).toBeNull();
    expect(
      ownerBlockedRedirectPath(
        me({
          tenant: {
            id: 't1',
            name: 'Escritório',
            cnpj: '123',
            status: 'ACTIVE',
            openQueueEnabled: false,
            planCode: 'starter',
            accessLevel: 'FULL',
          },
        }),
        '/app/gestao',
      ),
    ).toBeNull();
  });
});
