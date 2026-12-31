import { describe, expect, it } from 'vitest';

import {
  isSubscriptionBillingEvent,
  shouldSupersedeSubscriptionBillingEvent,
} from './billing-webhook-stale';

describe('billing-webhook-stale', () => {
  it('reconhece eventos de assinatura/pagamento', () => {
    expect(isSubscriptionBillingEvent('PAYMENT_OVERDUE')).toBe(true);
    expect(isSubscriptionBillingEvent('PAYMENT_CONFIRMED')).toBe(true);
    expect(isSubscriptionBillingEvent('PAYMENT_RECEIVED')).toBe(true);
    expect(isSubscriptionBillingEvent('SUBSCRIPTION_DELETED')).toBe(true);
    expect(isSubscriptionBillingEvent('PAYMENT_CREATED')).toBe(false);
  });

  it('supersede quando a assinatura não é a mais recente', () => {
    for (const eventType of [
      'PAYMENT_OVERDUE',
      'PAYMENT_CONFIRMED',
      'PAYMENT_RECEIVED',
      'SUBSCRIPTION_DELETED',
    ]) {
      expect(
        shouldSupersedeSubscriptionBillingEvent({
          isLatestSubscription: false,
          subscriptionStatus: 'ACTIVE',
          eventType,
        }),
      ).toBe(true);
    }
  });

  it('não supersede overdue/confirmed da assinatura vigente', () => {
    expect(
      shouldSupersedeSubscriptionBillingEvent({
        isLatestSubscription: true,
        subscriptionStatus: 'ACTIVE',
        eventType: 'PAYMENT_OVERDUE',
      }),
    ).toBe(false);
    expect(
      shouldSupersedeSubscriptionBillingEvent({
        isLatestSubscription: true,
        subscriptionStatus: 'OVERDUE',
        eventType: 'PAYMENT_CONFIRMED',
      }),
    ).toBe(false);
  });

  it('supersede DELETE de assinatura já CANCELED (mesmo sendo a latest)', () => {
    expect(
      shouldSupersedeSubscriptionBillingEvent({
        isLatestSubscription: true,
        subscriptionStatus: 'CANCELED',
        eventType: 'SUBSCRIPTION_DELETED',
      }),
    ).toBe(true);
  });

  it('não supersede DELETE da assinatura vigente ainda ativa', () => {
    expect(
      shouldSupersedeSubscriptionBillingEvent({
        isLatestSubscription: true,
        subscriptionStatus: 'ACTIVE',
        eventType: 'SUBSCRIPTION_DELETED',
      }),
    ).toBe(false);
  });
});
