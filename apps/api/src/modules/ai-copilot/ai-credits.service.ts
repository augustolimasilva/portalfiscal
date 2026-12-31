import { HttpStatus, Injectable } from '@nestjs/common';
import { currentMonthWindowUtc, ErrorCodes } from '@saas-fiscal/shared';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  /**
   * Débito atômico: lock do tenant + soma de créditos do mês + insert do log
   * na mesma transação RLS. Cache hit e 0 chamadas LLM usam credits=0.
   */
  async debitAndLog(input: UsageLogInput): Promise<void> {
    await this.reserveCredits(input);
  }

  /**
   * Reserva créditos antes da chamada LLM, sob o mesmo lock do tenant.
   * Retorna o id do log para settle/refund.
   */
  async reserveCredits(input: UsageLogInput): Promise<string> {
    return this.prisma.withTenant(input.tenantId, async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM tenants WHERE id = CAST(${input.tenantId} AS uuid) FOR UPDATE
      `;

      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { id: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const limits = await this.planLimits.resolveEffectiveLimits(
        tx,
        input.tenantId,
      );
      const { startUtc, endUtc } = currentMonthWindowUtc();

      if (input.credits > 0) {
        const usage = await tx.aiUsageLog.aggregate({
          where: {
            tenantId: input.tenantId,
            createdAt: { gte: startUtc, lt: endUtc },
          },
          _sum: { credits: true },
        });
        const used = usage._sum.credits ?? 0;
        if (used + input.credits > limits.maxAiCredits) {
          throw new ApiException(
            ErrorCodes.AI_CREDITS_INSUFFICIENT,
            'Créditos de IA insuficientes para esta operação',
            HttpStatus.PAYMENT_REQUIRED,
            {
              used,
              requested: input.credits,
              maxAiCredits: limits.maxAiCredits,
            },
          );
        }
      }

      const created = await tx.aiUsageLog.create({
        data: {
          tenantId: input.tenantId,
          clientId: input.clientId ?? null,
          userId:
            input.userId && input.userId.length > 0 ? input.userId : null,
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
      return created.id;
    });
  }

  async settleReservation(
    tenantId: string,
    logId: string,
    patch: {
      provider: AiProviderName;
      model: string;
      tokensIn: number;
      tokensOut: number;
      latencyMs: number;
    },
  ): Promise<void> {
    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.aiUsageLog.update({
        where: { id: logId },
        data: {
          provider: PROVIDER_ENUM[patch.provider],
          model: patch.model,
          tokensIn: patch.tokensIn,
          tokensOut: patch.tokensOut,
          latencyMs: patch.latencyMs,
        },
      });
    });
  }

  async refundReservation(tenantId: string, logId: string): Promise<void> {
    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.aiUsageLog.update({
        where: { id: logId },
        data: { credits: 0 },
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
        select: { id: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      const limits = await this.planLimits.resolveEffectiveLimits(tx, tenantId);
      const { startUtc, endUtc } = currentMonthWindowUtc();
      const usage = await tx.aiUsageLog.aggregate({
        where: {
          tenantId,
          createdAt: { gte: startUtc, lt: endUtc },
        },
        _sum: { credits: true },
      });
      const used = usage._sum.credits ?? 0;
      if (used + credits > limits.maxAiCredits) {
        throw new ApiException(
          ErrorCodes.AI_CREDITS_INSUFFICIENT,
          'Créditos de IA insuficientes para esta operação',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
    });
  }
}
