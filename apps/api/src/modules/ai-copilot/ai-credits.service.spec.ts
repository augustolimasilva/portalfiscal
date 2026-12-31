import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { AiCreditsService } from './ai-credits.service';

const databaseUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL (app_user) é obrigatório para o teste de créditos');
}
if (!migrationUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL (postgres) é obrigatório para o teste de créditos',
  );
}

describe('AiCreditsService — PostgreSQL real (app_user)', () => {
  const admin = new PrismaClient({
    datasources: { db: { url: migrationUrl } },
  });
  const prisma = new PrismaService();
  const credits = new AiCreditsService(prisma, new PlanLimitsService());

  const planId = randomUUID();
  const tenantId = randomUUID();
  const suffix = tenantId.slice(0, 8);

  beforeAll(async () => {
    await admin.$connect();
    await prisma.$connect();

    await admin.plan.create({
      data: {
        id: planId,
        code: `credits-${suffix}`,
        name: 'Credits Test',
        priceCents: 1000,
        maxClients: 5,
        maxXmlsMonth: 100,
        maxAiCredits: 2,
      },
    });
    await admin.tenant.create({
      data: {
        id: tenantId,
        cnpj: `9${suffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Escritorio Creditos',
        slug: `creditos-${suffix}`,
        planId,
      },
    });
  });

  afterAll(async () => {
    await admin.aiUsageLog.deleteMany({ where: { tenantId } });
    await admin.tenant.deleteMany({ where: { id: tenantId } });
    await admin.plan.deleteMany({ where: { id: planId } });
    await admin.$disconnect();
    await prisma.$disconnect();
  });

  const usage = {
    tenantId,
    feature: 'CLASSIFY_CCLASSTRIB' as const,
    provider: 'openai' as const,
    model: 'mock',
    tokensIn: 10,
    tokensOut: 10,
    cacheHit: false,
    latencyMs: 5,
  };

  it('debita créditos de forma atômica e bloqueia saldo insuficiente com 402', async () => {
    await credits.debitAndLog({ ...usage, credits: 1 });
    await credits.debitAndLog({ ...usage, credits: 1 });

    const used = await prisma.withTenant(tenantId, async (tx) => {
      const agg = await tx.aiUsageLog.aggregate({
        where: { tenantId },
        _sum: { credits: true },
      });
      return agg._sum.credits ?? 0;
    });
    expect(used).toBe(2);

    await expect(
      credits.debitAndLog({ ...usage, credits: 1 }),
    ).rejects.toMatchObject({
      code: ErrorCodes.AI_CREDITS_INSUFFICIENT,
    });

    try {
      await credits.debitAndLog({ ...usage, credits: 1 });
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    }

    const afterReject = await prisma.withTenant(tenantId, async (tx) => {
      const agg = await tx.aiUsageLog.aggregate({
        where: { tenantId },
        _sum: { credits: true },
      });
      return agg._sum.credits ?? 0;
    });
    expect(afterReject).toBe(2);
  });

  it('impede saldo negativo sob débitos concorrentes', async () => {
    const racePlanId = randomUUID();
    const raceTenantId = randomUUID();
    const raceSuffix = raceTenantId.slice(0, 8);
    await admin.plan.create({
      data: {
        id: racePlanId,
        code: `race-${raceSuffix}`,
        name: 'Race Test',
        priceCents: 1000,
        maxClients: 5,
        maxXmlsMonth: 100,
        maxAiCredits: 1,
      },
    });
    await admin.tenant.create({
      data: {
        id: raceTenantId,
        cnpj: `8${raceSuffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Escritorio Race',
        slug: `race-${raceSuffix}`,
        planId: racePlanId,
      },
    });

    const raceUsage = { ...usage, tenantId: raceTenantId, credits: 1 };
    const results = await Promise.allSettled([
      credits.debitAndLog(raceUsage),
      credits.debitAndLog(raceUsage),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason as ApiException;
    expect(reason.code).toBe(ErrorCodes.AI_CREDITS_INSUFFICIENT);

    const used = await prisma.withTenant(raceTenantId, async (tx) => {
      const agg = await tx.aiUsageLog.aggregate({
        where: { tenantId: raceTenantId },
        _sum: { credits: true },
      });
      return agg._sum.credits ?? 0;
    });
    expect(used).toBe(1);

    await admin.aiUsageLog.deleteMany({ where: { tenantId: raceTenantId } });
    await admin.tenant.deleteMany({ where: { id: raceTenantId } });
    await admin.plan.deleteMany({ where: { id: racePlanId } });
  });

  it('B6: reserva crédito e estorna quando a chamada LLM falha', async () => {
    const refundPlanId = randomUUID();
    const refundTenantId = randomUUID();
    const refundSuffix = refundTenantId.slice(0, 8);
    await admin.plan.create({
      data: {
        id: refundPlanId,
        code: `refund-${refundSuffix}`,
        name: 'Refund Test',
        priceCents: 1000,
        maxClients: 5,
        maxXmlsMonth: 100,
        maxAiCredits: 1,
      },
    });
    await admin.tenant.create({
      data: {
        id: refundTenantId,
        cnpj: `7${refundSuffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Escritorio Refund',
        slug: `refund-${refundSuffix}`,
        planId: refundPlanId,
      },
    });

    const reservedId = await credits.reserveCredits({
      ...usage,
      tenantId: refundTenantId,
      credits: 1,
    });
    await credits.refundReservation(refundTenantId, reservedId);

    const used = await prisma.withTenant(refundTenantId, async (tx) => {
      const agg = await tx.aiUsageLog.aggregate({
        where: { tenantId: refundTenantId },
        _sum: { credits: true },
      });
      return agg._sum.credits ?? 0;
    });
    expect(used).toBe(0);

    await credits.debitAndLog({
      ...usage,
      tenantId: refundTenantId,
      credits: 1,
    });
    await expect(
      credits.debitAndLog({
        ...usage,
        tenantId: refundTenantId,
        credits: 1,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.AI_CREDITS_INSUFFICIENT });

    await admin.aiUsageLog.deleteMany({ where: { tenantId: refundTenantId } });
    await admin.tenant.deleteMany({ where: { id: refundTenantId } });
    await admin.plan.deleteMany({ where: { id: refundPlanId } });
  });
});
