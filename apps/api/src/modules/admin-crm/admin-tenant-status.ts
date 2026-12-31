/**
 * Destino da reativação a partir do estado atual da assinatura
 * (Arquiteto #70 item 4 + decisão Augusto: CANCELED só pelo backoffice).
 */
export type LatestSubscriptionSnapshot = {
  status: string | null;
};

export function resolveReactivationStatus(
  latest: LatestSubscriptionSnapshot | null,
): 'ACTIVE' | 'PAST_DUE' | 'TRIAL' | 'CANCELED' {
  const status = latest?.status ?? null;
  if (status === 'CANCELED') return 'CANCELED';
  if (status === 'OVERDUE') return 'PAST_DUE';
  if (status === 'ACTIVE') return 'ACTIVE';
  // Sem assinatura ou TRIAL
  return 'TRIAL';
}
