import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@saas-fiscal/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  parseTenantLimitOverrides,
  PlanLimitsService,
} from './plan-limits.service';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;

if (!migrationUrl) {
  throw new Error('DATABASE_MIGRATION_URL é obrigatório');
}

describe('PlanLimitsService — override no tenant', () => {
  const admin = new PrismaClient({
    datasources: { db: { url: migrationUrl } },
  });
  const service = new PlanLimitsService();

  const planId = randomUUID();
  const tenantWithOverride = randomUUID();
  const tenantWithout = randomUUID();
  const tenantLegacySubOnly = randomUUID();
  const suffix = planId.slice(0, 8);

  beforeAll(async () => {
    await admin.$connect();
    await admin.plan.create({
      data: {
        id: planId,
        code: `pl-${suffix}`,
        name: 'Plan Limits',
        priceCents: 9900,
        maxClients: 10,
        maxXmlsMonth: 1000,
        maxAiCredits: 100,
      },
    });

    await admin.tenant.create({
      data: {
        id: tenantWithOverride,
        cnpj: `2${suffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Com override',
        slug: `ovr-${suffix}`,
        planId,
        status: 'TRIAL',
        limitOverridesJson: { maxClients: 42, maxAiCredits: 7 },
      },
    });

    await admin.tenant.create({
      data: {
        id: tenantWithout,
        cnpj: `3${suffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Sem override',
        slug: `no-${suffix}`,
        planId,
        status: 'TRIAL',
      },
    });

    // Override só na subscription legada — NÃO deve afetar o efetivo.
    await admin.tenant.create({
      data: {
        id: tenantLegacySubOnly,
        cnpj: `4${suffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Legado sub',
        slug: `leg-${suffix}`,
        planId,
        status: 'TRIAL',
      },
    });
    await admin.subscription.create({
      data: {
        tenantId: tenantLegacySubOnly,
        planId,
        status: 'ACTIVE',
        overrideLimitsJson: { maxClients: 999 },
      },
    });
  });

  afterAll(async () => {
    await admin.subscription.deleteMany({
      where: { tenantId: tenantLegacySubOnly },
    });
    await admin.tenant.deleteMany({
      where: {
        id: {
          in: [tenantWithOverride, tenantWithout, tenantLegacySubOnly],
        },
      },
    });
    await admin.plan.deleteMany({ where: { id: planId } });
    await admin.$disconnect();
  });

  it('parseTenantLimitOverrides rejeita vazio/inválido e aceita chaves válidas', () => {
    expect(parseTenantLimitOverrides(null)).toBeNull();
    expect(parseTenantLimitOverrides({})).toBeNull();
    expect(parseTenantLimitOverrides({ maxClients: -1 })).toBeNull();
    expect(parseTenantLimitOverrides({ maxClients: 1.5 })).toBeNull();
    expect(parseTenantLimitOverrides({ maxClients: 3 })).toEqual({
      maxClients: 3,
    });
  });

  it('CA-69.35 — efetivo com override sem assinatura (trial)', async () => {
    const limits = await service.resolveEffectiveLimits(
      admin,
      tenantWithOverride,
    );
    expect(limits).toEqual({
      maxClients: 42,
      maxXmlsMonth: 1000,
      maxAiCredits: 7,
      overridden: true,
    });
  });

  it('CA-69.36 — sem override usa plano; overridden=false', async () => {
    const limits = await service.resolveEffectiveLimits(admin, tenantWithout);
    expect(limits).toEqual({
      maxClients: 10,
      maxXmlsMonth: 1000,
      maxAiCredits: 100,
      overridden: false,
    });
  });

  it('ignora override legado em subscriptions.override_limits_json', async () => {
    const limits = await service.resolveEffectiveLimits(
      admin,
      tenantLegacySubOnly,
    );
    expect(limits.overridden).toBe(false);
    expect(limits.maxClients).toBe(10);
  });
});
