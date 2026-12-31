import { describe, expect, it } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';

import {
  canManageIntegrations,
  canMutateBatches,
  canRunSimulations,
  canUpdateFindingStatus,
  canUseAiMutations,
  canWriteFiscalActions,
  isImpersonationSession,
  isReadOnlySession,
} from './impersonation';

function me(
  impersonation?: AuthMeResponse['impersonation'],
): AuthMeResponse {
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
      cnpj: '12345678000199',
      status: 'ACTIVE',
      openQueueEnabled: false,
      planCode: 'STARTER',
    },
    quotas: {
      clientsUsed: 1,
      clientsMax: 10,
      xmlsMonthUsed: 0,
      xmlsMonthMax: 1000,
      aiCreditsUsed: 0,
      aiCreditsMax: 100,
    },
    impersonation,
  };
}

describe('isReadOnlySession (#21)', () => {
  it('é true apenas em impersonação READ_ONLY', () => {
    expect(isReadOnlySession(me())).toBe(false);
    expect(
      isReadOnlySession(
        me({
          id: 'i1',
          platformUserName: 'Suporte',
          mode: 'DIAGNOSTIC_RETRY',
          expiresAt: new Date().toISOString(),
          reason: 'ticket-12345',
        }),
      ),
    ).toBe(false);
    expect(
      isReadOnlySession(
        me({
          id: 'i1',
          platformUserName: 'Suporte',
          mode: 'READ_ONLY',
          expiresAt: new Date().toISOString(),
          reason: 'ticket-12345',
        }),
      ),
    ).toBe(true);
  });

  it('bloqueia geração/envio em READ_ONLY e DIAGNOSTIC_RETRY (PR #93 QA)', () => {
    const readOnly = me({
      id: 'i1',
      platformUserName: 'Suporte',
      mode: 'READ_ONLY',
      expiresAt: new Date().toISOString(),
      reason: 'ticket-12345',
    });
    const diagnostic = me({
      id: 'i2',
      platformUserName: 'Suporte',
      mode: 'DIAGNOSTIC_RETRY',
      expiresAt: new Date().toISOString(),
      reason: 'ticket-12345',
    });
    expect(isImpersonationSession(readOnly)).toBe(true);
    expect(isImpersonationSession(diagnostic)).toBe(true);
    expect(canWriteFiscalActions(readOnly)).toBe(false);
    expect(canWriteFiscalActions(diagnostic)).toBe(false);
    expect(canWriteFiscalActions(me())).toBe(true);
  });

  it('bloqueia upload e PATCH de status para VIEWER', () => {
    const viewer = me();
    viewer.user.role = 'VIEWER';
    expect(canMutateBatches(viewer)).toBe(false);
    expect(canUpdateFindingStatus(viewer)).toBe(false);
    expect(canMutateBatches(me())).toBe(true);
  });

  it('bloqueia IA e simulações para VIEWER e READ_ONLY', () => {
    const viewer = me();
    viewer.user.role = 'VIEWER';
    expect(canUseAiMutations(viewer)).toBe(false);
    expect(canRunSimulations(viewer)).toBe(false);
    expect(canWriteFiscalActions(viewer)).toBe(false);
    expect(canManageIntegrations(viewer)).toBe(false);

    const readOnly = me({
      id: 'i1',
      platformUserName: 'Suporte',
      mode: 'READ_ONLY',
      expiresAt: new Date().toISOString(),
      reason: 'ticket-12345',
    });
    expect(canUseAiMutations(readOnly)).toBe(false);
    expect(canRunSimulations(readOnly)).toBe(false);
    expect(canWriteFiscalActions(readOnly)).toBe(false);
    expect(canManageIntegrations(readOnly)).toBe(false);
    expect(canUseAiMutations(me())).toBe(true);
    expect(canRunSimulations(me())).toBe(true);
    expect(canWriteFiscalActions(me())).toBe(true);
    expect(canManageIntegrations(me())).toBe(true);

    const admin = me();
    admin.user.role = 'FISCAL_ADMIN';
    expect(canManageIntegrations(admin)).toBe(true);

    const analyst = me();
    analyst.user.role = 'FISCAL_ANALYST';
    expect(canManageIntegrations(analyst)).toBe(false);
    expect(canWriteFiscalActions(analyst)).toBe(true);
  });
});
