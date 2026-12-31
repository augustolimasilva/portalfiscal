import { describe, expect, it } from 'vitest';

import {
  requiresNewCheckout,
  resolveCanceledReactivationStatus,
  resolveSuspendedReactivationStatus,
  resolveTrialEndsAtForCanceledReactivation,
} from './admin-tenant-status';

describe('resolveSuspendedReactivationStatus', () => {
  it('deriva destino a partir da assinatura mais recente', () => {
    expect(resolveSuspendedReactivationStatus({ status: 'ACTIVE' })).toBe(
      'ACTIVE',
    );
    expect(resolveSuspendedReactivationStatus({ status: 'OVERDUE' })).toBe(
      'PAST_DUE',
    );
    expect(resolveSuspendedReactivationStatus({ status: 'CANCELED' })).toBe(
      'CANCELED',
    );
    expect(resolveSuspendedReactivationStatus({ status: 'TRIAL' })).toBe(
      'TRIAL',
    );
    expect(resolveSuspendedReactivationStatus(null)).toBe('TRIAL');
  });
});

describe('resolveCanceledReactivationStatus', () => {
  it('ACTIVE/OVERDUE seguem a assinatura; CANCELED/TRIAL/ausente → TRIAL', () => {
    expect(resolveCanceledReactivationStatus({ status: 'ACTIVE' })).toBe(
      'ACTIVE',
    );
    expect(resolveCanceledReactivationStatus({ status: 'OVERDUE' })).toBe(
      'PAST_DUE',
    );
    expect(resolveCanceledReactivationStatus({ status: 'CANCELED' })).toBe(
      'TRIAL',
    );
    expect(resolveCanceledReactivationStatus({ status: 'TRIAL' })).toBe(
      'TRIAL',
    );
    expect(resolveCanceledReactivationStatus(null)).toBe('TRIAL');
  });
});

describe('requiresNewCheckout', () => {
  it('true quando não há assinatura vigente', () => {
    expect(requiresNewCheckout(null)).toBe(true);
    expect(requiresNewCheckout({ status: 'CANCELED' })).toBe(true);
    expect(requiresNewCheckout({ status: 'ACTIVE' })).toBe(false);
    expect(requiresNewCheckout({ status: 'OVERDUE' })).toBe(false);
    expect(requiresNewCheckout({ status: 'TRIAL' })).toBe(false);
  });
});

describe('resolveTrialEndsAtForCanceledReactivation', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');

  it('usa trialEndsAt futuro do PATCH quando informado', () => {
    const requested = new Date('2027-01-15T12:00:00.000Z');
    expect(
      resolveTrialEndsAtForCanceledReactivation({
        requestedTrialEndsAt: requested,
        currentTrialEndsAt: null,
        subscriptionPeriodEnd: null,
        now,
      }),
    ).toEqual(requested);
  });

  it('preserva a maior data futura entre period_end e trial atual', () => {
    const periodEnd = new Date('2026-12-20T12:00:00.000Z');
    const trial = new Date('2026-12-25T12:00:00.000Z');
    expect(
      resolveTrialEndsAtForCanceledReactivation({
        requestedTrialEndsAt: null,
        currentTrialEndsAt: trial,
        subscriptionPeriodEnd: periodEnd,
        now,
      }),
    ).toEqual(trial);
  });

  it('grava now() quando nenhuma data futura existe (nunca null)', () => {
    expect(
      resolveTrialEndsAtForCanceledReactivation({
        requestedTrialEndsAt: new Date('2026-01-01T00:00:00.000Z'),
        currentTrialEndsAt: new Date('2026-01-02T00:00:00.000Z'),
        subscriptionPeriodEnd: new Date('2026-01-03T00:00:00.000Z'),
        now,
      }),
    ).toEqual(now);
  });
});
