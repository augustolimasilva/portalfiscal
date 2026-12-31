/**
 * Cálculo de MRR (CA-70.11–14 + decisão Augusto/Arquiteto item 3).
 * Soma `plans.price_cents` de assinaturas ACTIVE cujo tenant não está SUSPENDED.
 * No máximo uma assinatura ACTIVE por tenant (a mais recente).
 */
export type MrrSubscriptionRow = {
  tenantId: string;
  tenantStatus: string;
  subscriptionStatus: string;
  priceCents: number;
  createdAt: Date;
};

export function computeMrrCents(rows: MrrSubscriptionRow[]): number {
  const bestByTenant = new Map<string, MrrSubscriptionRow>();

  for (const row of rows) {
    if (row.subscriptionStatus !== 'ACTIVE') continue;
    if (row.tenantStatus === 'SUSPENDED') continue;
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
