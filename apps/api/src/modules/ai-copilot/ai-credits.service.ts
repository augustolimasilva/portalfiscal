import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AiFeatureName, AiProviderName } from './ai.types';

const PROVIDER_ENUM: Record<AiProviderName, 'OPENAI' | 'ANTHROPIC' | 'XAI'> = {
  openai: 'OPENAI',
  anthropic: 'ANTHROPIC',
  xai: 'XAI',
};

const FEATURE_ENUM: Record<
  AiFeatureName,
  | 'CLASSIFY_CCLASSTRIB'
  | 'EXPLAIN_FINDING'
  | 'REPORT_EXECUTIVE_SUMMARY'
  | 'PRICING_EXPLANATION'
> = {
  CLASSIFY_CCLASSTRIB: 'CLASSIFY_CCLASSTRIB',
  EXPLAIN_FINDING: 'EXPLAIN_FINDING',
  REPORT_EXECUTIVE_SUMMARY: 'REPORT_EXECUTIVE_SUMMARY',
  PRICING_EXPLANATION: 'PRICING_EXPLANATION',
};

export type UsageLogInput = {
  tenantId: string;
  clientId?: string | null;
  userId?: string | null;
  feature: AiFeatureName;
  provider: AiProviderName;
  model: string;
  tokensIn: number;
  tokensOut: number;
  credits: number;
  cacheHit: boolean;
  latencyMs: number;
};

@Injectable()
export class AiCreditsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Débito atômico: lock do tenant + soma de créditos + insert do log
   * na mesma transação RLS. Cache hit e 0 chamadas LLM usam credits=0.
   */
  async debitAndLog(input: UsageLogInput): Promise<void> {
    await this.prisma.withTenant(input.tenantId, async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM tenants WHERE id = CAST(${input.tenantId} AS uuid) FOR UPDATE
      `;

      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        include: { plan: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      if (input.credits > 0) {
        const usage = await tx.aiUsageLog.aggregate({
          where: { tenantId: input.tenantId },
          _sum: { credits: true },
        });
        const used = usage._sum.credits ?? 0;
        if (used + input.credits > tenant.plan.maxAiCredits) {
          throw new ApiException(
            ErrorCodes.AI_CREDITS_INSUFFICIENT,
            'Créditos de IA insuficientes para esta operação',
            HttpStatus.PAYMENT_REQUIRED,
            {
              used,
              requested: input.credits,
              maxAiCredits: tenant.plan.maxAiCredits,
            },
          );
        }
      }

      await tx.aiUsageLog.create({
        data: {
          tenantId: input.tenantId,
          clientId: input.clientId ?? null,
          userId: input.userId ?? null,
          feature: FEATURE_ENUM[input.feature],
          provider: PROVIDER_ENUM[input.provider],
          model: input.model,
          tokensIn: input.tokensIn,
          tokensOut: input.tokensOut,
          credits: input.credits,
          cacheHit: input.cacheHit,
          latencyMs: input.latencyMs,
        },
      });
    });
  }

  async assertHasCredits(tenantId: string, credits: number): Promise<void> {
    if (credits <= 0) {
      return;
    }
    await this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        include: { plan: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      const usage = await tx.aiUsageLog.aggregate({
        where: { tenantId },
        _sum: { credits: true },
      });
      const used = usage._sum.credits ?? 0;
      if (used + credits > tenant.plan.maxAiCredits) {
        throw new ApiException(
          ErrorCodes.AI_CREDITS_INSUFFICIENT,
          'Créditos de IA insuficientes para esta operação',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
    });
  }
}
