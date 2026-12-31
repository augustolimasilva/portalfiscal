import { Injectable } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';
import { tenantLimitOverridesSchema } from '@saas-fiscal/shared';

export type EffectiveLimits = {
  maxClients: number;
  maxXmlsMonth: number;
  maxAiCredits: number;
  overridden: boolean;
};

type OverrideLimits = {
  maxClients?: number;
  maxXmlsMonth?: number;
  maxAiCredits?: number;
};

export function parseTenantLimitOverrides(value: unknown): OverrideLimits | null {
  const parsed = tenantLimitOverridesSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

@Injectable()
export class PlanLimitsService {
  /**
   * Limite efetivo = `tenants.limit_overrides_json` (quando válido), senão plano.
   * Vale com ou sem assinatura (trial). Override não chama Asaas (CA-69.35/36).
   */
  async resolveEffectiveLimits(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<EffectiveLimits> {
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId },
      include: { plan: true },
    });
    if (!tenant) {
      return {
        maxClients: 0,
        maxXmlsMonth: 0,
        maxAiCredits: 0,
        overridden: false,
      };
    }

    const override = parseTenantLimitOverrides(tenant.limitOverridesJson);
    const maxClients = override?.maxClients ?? tenant.plan.maxClients;
    const maxXmlsMonth = override?.maxXmlsMonth ?? tenant.plan.maxXmlsMonth;
    const maxAiCredits = override?.maxAiCredits ?? tenant.plan.maxAiCredits;
    const overridden = override != null;

    return { maxClients, maxXmlsMonth, maxAiCredits, overridden };
  }
}
