import { Injectable } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';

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

function parseOverride(value: unknown): OverrideLimits | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const out: OverrideLimits = {};
  let hasAny = false;
  for (const key of ['maxClients', 'maxXmlsMonth', 'maxAiCredits'] as const) {
    const n = raw[key];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0) {
      out[key] = n;
      hasAny = true;
    }
  }
  return hasAny ? out : null;
}

@Injectable()
export class PlanLimitsService {
  /**
   * Limite efetivo = override da assinatura mais recente, senão plano do tenant.
   * Sem assinatura (trial), vale o plano. Override não chama Asaas.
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

    const latestSub = await tx.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: { overrideLimitsJson: true },
    });

    const override = parseOverride(latestSub?.overrideLimitsJson);
    const maxClients = override?.maxClients ?? tenant.plan.maxClients;
    const maxXmlsMonth = override?.maxXmlsMonth ?? tenant.plan.maxXmlsMonth;
    const maxAiCredits = override?.maxAiCredits ?? tenant.plan.maxAiCredits;
    const overridden = override != null;

    return { maxClients, maxXmlsMonth, maxAiCredits, overridden };
  }
}
