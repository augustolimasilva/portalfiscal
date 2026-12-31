import { HttpStatus, Injectable } from '@nestjs/common';
import { currentMonthWindowUtc, ErrorCodes } from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';

import { ApiException } from '../../common/errors/api.exception';
import { PlanLimitsService } from './plan-limits.service';

@Injectable()
export class QuotaService {
  constructor(private readonly planLimits: PlanLimitsService) {}

  async lockTenant(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM tenants WHERE id = CAST(${tenantId} AS uuid) FOR UPDATE
    `;
  }

  async countXmlsInCurrentMonth(
    tx: Prisma.TransactionClient,
    tenantId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const { startUtc, endUtc } = currentMonthWindowUtc(now);
    const agg = await tx.xmlBatch.aggregate({
      where: {
        tenantId,
        createdAt: { gte: startUtc, lt: endUtc },
      },
      _sum: { totalFiles: true },
    });
    return agg._sum.totalFiles ?? 0;
  }

  async countAiCreditsInCurrentMonth(
    tx: Prisma.TransactionClient,
    tenantId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const { startUtc, endUtc } = currentMonthWindowUtc(now);
    const agg = await tx.aiUsageLog.aggregate({
      where: {
        tenantId,
        createdAt: { gte: startUtc, lt: endUtc },
      },
      _sum: { credits: true },
    });
    return agg._sum.credits ?? 0;
  }

  async countActiveClients(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<number> {
    return tx.client.count({ where: { tenantId, active: true } });
  }

  /**
   * Reserva cota de XMLs sob lock do tenant (CA-69.38).
   * Deve ser chamado na mesma transação que cria/atualiza o lote.
   */
  async reserveXmlQuota(
    tx: Prisma.TransactionClient,
    tenantId: string,
    files: number,
    now: Date = new Date(),
  ): Promise<{ used: number; max: number }> {
    if (files < 0) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Quantidade de arquivos inválida',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.lockTenant(tx, tenantId);
    const limits = await this.planLimits.resolveEffectiveLimits(tx, tenantId);
    const used = await this.countXmlsInCurrentMonth(tx, tenantId, now);
    if (used + files > limits.maxXmlsMonth) {
      throw new ApiException(
        ErrorCodes.TENANT_QUOTA_EXCEEDED,
        'Cota mensal de XMLs do plano atingida',
        HttpStatus.PAYMENT_REQUIRED,
        { used, requested: files, maxXmlsMonth: limits.maxXmlsMonth },
      );
    }
    return { used, max: limits.maxXmlsMonth };
  }

  /**
   * Pré-checagem para ZIP (sem reserva): se used >= limite, 402.
   */
  async assertXmlQuotaAvailable(
    tx: Prisma.TransactionClient,
    tenantId: string,
    now: Date = new Date(),
  ): Promise<void> {
    await this.lockTenant(tx, tenantId);
    const limits = await this.planLimits.resolveEffectiveLimits(tx, tenantId);
    const used = await this.countXmlsInCurrentMonth(tx, tenantId, now);
    if (used >= limits.maxXmlsMonth) {
      throw new ApiException(
        ErrorCodes.TENANT_QUOTA_EXCEEDED,
        'Cota mensal de XMLs do plano atingida',
        HttpStatus.PAYMENT_REQUIRED,
        { used, maxXmlsMonth: limits.maxXmlsMonth },
      );
    }
  }

  async assertClientQuotaAvailable(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<void> {
    await this.lockTenant(tx, tenantId);
    const limits = await this.planLimits.resolveEffectiveLimits(tx, tenantId);
    const used = await this.countActiveClients(tx, tenantId);
    if (used >= limits.maxClients) {
      throw new ApiException(
        ErrorCodes.TENANT_QUOTA_EXCEEDED,
        'Cota de estabelecimentos do plano atingida',
        HttpStatus.PAYMENT_REQUIRED,
        { used, maxClients: limits.maxClients },
      );
    }
  }
}
