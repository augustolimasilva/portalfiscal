import { describe, expect, it } from 'vitest';

import {
  apiKeysBlockedMessage,
  invoiceStatusLabel,
  quotaLevel,
  quotaMessage,
  resolveTenantAccessBanner,
  subscriptionStatusLabel,
  tenantStatusLabel,
} from './billing-ui';

describe('billing-ui labels', () => {
  it('rotula status do escritório e assinatura', () => {
    expect(tenantStatusLabel('ACTIVE')).toBe('Ativo');
    expect(tenantStatusLabel('TRIAL', { trialExpired: true })).toBe(
      'Período de teste encerrado',
    );
    expect(subscriptionStatusLabel('OVERDUE')).toBe('Pagamento em atraso');
    expect(invoiceStatusLabel('RECEIVED')).toBe('Pago');
    expect(invoiceStatusLabel('WEIRD')).toBe('Situação não informada');
  });

  it('distingue mensagem BLOCKED cancelada vs suspensa', () => {
    expect(apiKeysBlockedMessage('CANCELED')).toMatch(/cancelada/);
    expect(apiKeysBlockedMessage('SUSPENDED')).toMatch(/suspensa/);
    expect(apiKeysBlockedMessage('ACTIVE')).toMatch(/suspensa/);
  });

  it('calcula níveis de cota 79/80/100/acima', () => {
    expect(quotaLevel(79, 100)).toBe('ok');
    expect(quotaLevel(80, 100)).toBe('warn');
    expect(quotaLevel(100, 100)).toBe('full');
    expect(quotaLevel(120, 100)).toBe('over');
    expect(quotaMessage('clients', 80, 100)).toContain('80 de 100');
    expect(quotaMessage('xmls', 100, 100)).toContain('atingido');
    expect(quotaMessage('aiCredits', 110, 100)).toContain('acima do limite');
  });

  it('monta avisos por status do tenant', () => {
    expect(resolveTenantAccessBanner({ tenantStatus: 'PAST_DUE' })?.kind).toBe(
      'PAST_DUE',
    );
    expect(
      resolveTenantAccessBanner({
        tenantStatus: 'TRIAL',
        trialEndsAt: '2020-01-01T00:00:00.000Z',
      })?.kind,
    ).toBe('TRIAL_EXPIRED');
    expect(
      resolveTenantAccessBanner({
        tenantStatus: 'SUSPENDED',
        subscriptionStatus: 'ACTIVE',
      })?.kind,
    ).toBe('SUSPENDED_PAID');
    expect(
      resolveTenantAccessBanner({
        tenantStatus: 'CANCELED',
        currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      })?.message,
    ).toContain('acesso continua até');
  });
});
