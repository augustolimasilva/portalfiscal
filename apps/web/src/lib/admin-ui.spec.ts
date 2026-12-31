import { describe, expect, it } from 'vitest';

import {
  previewCanceledReactivation,
  previewSuspendedReactivation,
} from './admin-ui';

describe('previewCanceledReactivation', () => {
  it('ACTIVE → Ativo sem novo checkout', () => {
    const preview = previewCanceledReactivation('ACTIVE');
    expect(preview.resultingStatus).toBe('ACTIVE');
    expect(preview.requiresNewCheckout).toBe(false);
    expect(preview.summary).toContain('Ativo');
  });

  it('OVERDUE → Pagamento em atraso', () => {
    const preview = previewCanceledReactivation('OVERDUE');
    expect(preview.resultingStatus).toBe('PAST_DUE');
    expect(preview.requiresNewCheckout).toBe(false);
  });

  it('CANCELED/ausente → Trial com novo checkout', () => {
    expect(previewCanceledReactivation('CANCELED').resultingStatus).toBe(
      'TRIAL',
    );
    expect(previewCanceledReactivation('CANCELED').requiresNewCheckout).toBe(
      true,
    );
    expect(previewCanceledReactivation(null).requiresNewCheckout).toBe(true);
    expect(previewCanceledReactivation(undefined).summary).toContain(
      'Período de teste',
    );
  });

  it('assinatura TRIAL → Trial sem requiresNewCheckout', () => {
    const preview = previewCanceledReactivation('TRIAL');
    expect(preview.resultingStatus).toBe('TRIAL');
    expect(preview.requiresNewCheckout).toBe(false);
  });
});

describe('previewSuspendedReactivation', () => {
  it('mantém CANCELED quando a assinatura está cancelada', () => {
    expect(previewSuspendedReactivation('CANCELED').resultingStatus).toBe(
      'CANCELED',
    );
  });

  it('ACTIVE → Ativo', () => {
    expect(previewSuspendedReactivation('ACTIVE').resultingStatus).toBe(
      'ACTIVE',
    );
  });
});
