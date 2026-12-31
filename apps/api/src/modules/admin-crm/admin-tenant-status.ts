/**
 * Destinos de reativação (Arquiteto #70 §4 + decisão Augusto 30/12/2026).
 */

export type LatestSubscriptionSnapshot = {
  status: string | null;
  currentPeriodEnd?: Date | null;
};

/** Reativação a partir de SUSPENDED: assinatura CANCELED mantém tenant CANCELED. */
export function resolveSuspendedReactivationStatus(
  latest: LatestSubscriptionSnapshot | null,
): 'ACTIVE' | 'PAST_DUE' | 'TRIAL' | 'CANCELED' {
  const status = latest?.status ?? null;
  if (status === 'CANCELED') return 'CANCELED';
  if (status === 'OVERDUE') return 'PAST_DUE';
  if (status === 'ACTIVE') return 'ACTIVE';
  return 'TRIAL';
}

/**
 * Reativação a partir de CANCELED: sem assinatura vigente → TRIAL (somente leitura
 * se trial expirado); ACTIVE/OVERDUE seguem a assinatura.
 */
export function resolveCanceledReactivationStatus(
  latest: LatestSubscriptionSnapshot | null,
): 'ACTIVE' | 'PAST_DUE' | 'TRIAL' {
  const status = latest?.status ?? null;
  if (status === 'ACTIVE') return 'ACTIVE';
  if (status === 'OVERDUE') return 'PAST_DUE';
  // CANCELED | TRIAL | ausente
  return 'TRIAL';
}

export function requiresNewCheckout(latest: LatestSubscriptionSnapshot | null): boolean {
  const status = latest?.status ?? null;
  return status == null || status === 'CANCELED';
}

/**
 * trialEndsAt ao reativar CANCELED → TRIAL.
 * Nunca null (TenantAccessPolicy trata TRIAL sem data como FULL).
 */
export function resolveTrialEndsAtForCanceledReactivation(input: {
  requestedTrialEndsAt?: Date | null;
  currentTrialEndsAt: Date | null;
  subscriptionPeriodEnd: Date | null;
  now?: Date;
}): Date {
  const now = input.now ?? new Date();
  if (
    input.requestedTrialEndsAt != null &&
    input.requestedTrialEndsAt.getTime() > now.getTime()
  ) {
    return input.requestedTrialEndsAt;
  }

  const candidates = [input.subscriptionPeriodEnd, input.currentTrialEndsAt].filter(
    (d): d is Date => d != null && d.getTime() > now.getTime(),
  );
  if (candidates.length === 0) {
    return now;
  }
  return candidates.reduce((a, b) => (a.getTime() >= b.getTime() ? a : b));
}

/** @deprecated Use resolveSuspendedReactivationStatus */
export const resolveReactivationStatus = resolveSuspendedReactivationStatus;
