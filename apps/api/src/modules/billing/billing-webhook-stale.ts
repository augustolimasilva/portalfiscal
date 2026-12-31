/** Eventos Asaas que alteram status de assinatura/tenant. */
export function isSubscriptionBillingEvent(eventType: string): boolean {
  return (
    eventType === 'PAYMENT_OVERDUE' ||
    eventType === 'PAYMENT_CONFIRMED' ||
    eventType === 'PAYMENT_RECEIVED' ||
    eventType === 'SUBSCRIPTION_DELETED'
  );
}

/**
 * Evento de assinatura/pagamento que não deve alterar o tenant vigente.
 *
 * - Assinatura que não é a mais recente do tenant (ex.: após reativação).
 * - SUBSCRIPTION_DELETED de assinatura já CANCELED (evento atrasado).
 */
export function shouldSupersedeSubscriptionBillingEvent(input: {
  isLatestSubscription: boolean;
  subscriptionStatus: string;
  eventType: string;
}): boolean {
  if (!isSubscriptionBillingEvent(input.eventType)) {
    return false;
  }
  if (!input.isLatestSubscription) {
    return true;
  }
  return (
    input.eventType === 'SUBSCRIPTION_DELETED' &&
    input.subscriptionStatus === 'CANCELED'
  );
}
