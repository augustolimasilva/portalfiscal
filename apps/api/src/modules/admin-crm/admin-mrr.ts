/**
 * Cálculo de MRR (CA-70.11–14 + decisão Augusto/Arquiteto §3, 30/12/2026).
 * Soma `plans.price_cents` das assinaturas ACTIVE (plano atual da assinatura).
 * Status do tenant NÃO entra no cálculo (SUSPENDED com ACTIVE conta).
 * No máximo uma assinatura ACTIVE por tenant (a mais recente).
 */
export type MrrSubscriptionRow = {
  tenantId: string;
  subscriptionStatus: string;
  priceCents: number;
  createdAt: Date;
};

export function computeMrrCents(rows: MrrSubscriptionRow[]): number {
  const bestByTenant = new Map<string, MrrSubscriptionRow>();

  for (const row of rows) {
    if (row.subscriptionStatus !== 'ACTIVE') continue;
    const prev = bestByTenant.get(row.tenantId);
    if (!prev || row.createdAt > prev.createdAt) {
      bestByTenant.set(row.tenantId, row);
    }
  }

  let total = 0;
  for (const row of bestByTenant.values()) {
    total += row.priceCents;
  }
  return total;
}
