import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { PlanLimitsService } from './plan-limits.service';
import { TenantLimitOverridesService } from './tenant-limit-overrides.service';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios',
  );
}

describe('TenantLimitOverridesService — auditoria plataforma', () => {
  const admin = new PrismaClient({
    datasources: { db: { url: migrationUrl } },
  });
  let platform: PlatformPrismaService;
  let service: TenantLimitOverridesService;
  const planLimits = new PlanLimitsService();

  const planId = randomUUID();
  const tenantId = randomUUID();
  const platformUserId = randomUUID();
  const suffix = planId.slice(0, 8);

  beforeAll(async () => {
    process.env.DATABASE_PLATFORM_URL = platformUrl;
    await admin.$connect();
    platform = new PlatformPrismaService();
    await platform.$connect();
    service = new TenantLimitOverridesService(platform);

    await admin.plan.create({
      data: {
        id: planId,
        code: `tlo-${suffix}`,
        name: 'Override Plan',
        priceCents: 1000,
        maxClients: 5,
        maxXmlsMonth: 50,
        maxAiCredits: 10,
      },
    });
    await admin.platformUser.create({
      data: {
        id: platformUserId,
        email: `plat-${suffix}@example.com`,
        name: 'Platform Op',
        passwordHash: 'x',
        role: 'PLATFORM_SUPER_ADMIN',
        totpEnabled: true,
      },
    });
    await admin.tenant.create({
      data: {
        id: tenantId,
        cnpj: `5${suffix.replace(/-/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: 'Override Tenant',
        slug: `tlo-${suffix}`,
        planId,
        status: 'TRIAL',
      },
    });
  });

  afterAll(async () => {
    await admin.auditLog.deleteMany({ where: { tenantId } });
    await admin.tenant.deleteMany({ where: { id: tenantId } });
    await admin.platformUser.deleteMany({ where: { id: platformUserId } });
    await admin.plan.deleteMany({ where: { id: planId } });
    await platform.$disconnect();
    await admin.$disconnect();
  });

  it('grava override + audit TENANT_LIMITS_OVERRIDDEN com before/after/reason/autor', async () => {
    const result = await service.setOverrides({
      tenantId,
      platformUserId,
      body: {
        limits: { maxClients: 99, maxXmlsMonth: 200 },
        reason: 'Ajuste comercial aprovado pelo PMO',
      },
    });

    expect(result.before).toBeNull();
    expect(result.after).toEqual({ maxClients: 99, maxXmlsMonth: 200 });

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.limitOverridesJson).toEqual({
      maxClients: 99,
      maxXmlsMonth: 200,
    });

    const audit = await admin.auditLog.findFirst({
      where: { tenantId, action: 'TENANT_LIMITS_OVERRIDDEN' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toMatchObject({
      actorType: 'PLATFORM_USER',
      actorId: platformUserId,
      tenantId,
      action: 'TENANT_LIMITS_OVERRIDDEN',
    });
    expect(audit?.payloadJson).toMatchObject({
      before: null,
      after: { maxClients: 99, maxXmlsMonth: 200 },
      reason: 'Ajuste comercial aprovado pelo PMO',
    });

    const effective = await planLimits.resolveEffectiveLimits(admin, tenantId);
    expect(effective).toEqual({
      maxClients: 99,
      maxXmlsMonth: 200,
      maxAiCredits: 10,
      overridden: true,
    });
  });

  it('remove override + audit TENANT_LIMITS_OVERRIDE_REMOVED', async () => {
    await service.setOverrides({
      tenantId,
      platformUserId,
      body: {
        limits: null,
        reason: 'Remoção do override após revisão CRC',
      },
    });

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.limitOverridesJson).toBeNull();

    const audit = await admin.auditLog.findFirst({
      where: { tenantId, action: 'TENANT_LIMITS_OVERRIDE_REMOVED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.actorId).toBe(platformUserId);
    expect(audit?.payloadJson).toMatchObject({
      after: null,
      reason: 'Remoção do override após revisão CRC',
    });

    const effective = await planLimits.resolveEffectiveLimits(admin, tenantId);
    expect(effective.overridden).toBe(false);
    expect(effective.maxClients).toBe(5);
  });

  it('rejeita reason curto / body inválido', async () => {
    await expect(
      service.setOverrides({
        tenantId,
        platformUserId,
        body: { limits: { maxClients: 1 }, reason: 'curto' },
      }),
    ).rejects.toBeInstanceOf(ApiException);

    try {
      await service.setOverrides({
        tenantId,
        platformUserId,
        body: { limits: {}, reason: 'Motivo longo o suficiente' },
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiException);
      expect((err as ApiException).code).toBe(ErrorCodes.VALIDATION_FAILED);
    }
  });
});
