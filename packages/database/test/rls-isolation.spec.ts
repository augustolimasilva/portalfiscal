import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  Prisma,
  PrismaClient,
  createRlsPrismaClient,
  withTenantTransaction,
} from '../src/index';

const databaseUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL (app_user) is required for RLS isolation tests');
}

if (!migrationUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL (postgres) is required for RLS isolation tests',
  );
}

if (!platformUrl) {
  throw new Error(
    'DATABASE_PLATFORM_URL (platform_user) is required for RLS isolation tests',
  );
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isPermissionDenied(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /permission denied|denied for (table|relation|column)/i.test(message);
}

describe('PostgreSQL RLS isolation', () => {
  const admin = new PrismaClient({
    datasources: { db: { url: migrationUrl } },
  });
  const app = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
  const platform = new PrismaClient({
    datasources: { db: { url: platformUrl } },
  });

  const planId = randomUUID();
  const planBId = randomUUID();
  const tenantAId = randomUUID();
  const tenantBId = randomUUID();
  const clientAId = randomUUID();
  const clientBId = randomUUID();
  const invoiceAId = randomUUID();
  const invoiceBId = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();
  const auditAId = randomUUID();
  const auditBId = randomUUID();
  const auditGlobalId = randomUUID();
  const platformUserId = randomUUID();

  const emailA = `owner-a-${tenantAId.slice(0, 8)}@example.com`;
  const emailB = `owner-b-${tenantBId.slice(0, 8)}@example.com`;
  const refreshHashA = sha256(`refresh-a-${tenantAId}`);
  const inviteHashB = sha256(`invite-b-${tenantBId}`);

  beforeAll(async () => {
    await admin.$connect();
    await app.$connect();
    await platform.$connect();

    await admin.plan.createMany({
      data: [
        {
          id: planId,
          code: `starter-${planId.slice(0, 8)}`,
          name: 'Starter Test',
          priceCents: 9900,
          maxClients: 10,
          maxXmlsMonth: 1000,
          maxAiCredits: 100,
        },
        {
          id: planBId,
          code: `pro-${planBId.slice(0, 8)}`,
          name: 'Pro Test',
          priceCents: 19900,
          maxClients: 50,
          maxXmlsMonth: 5000,
          maxAiCredits: 500,
        },
      ],
    });

    await admin.platformUser.create({
      data: {
        id: platformUserId,
        email: `admin-${platformUserId.slice(0, 8)}@fiscospulse.internal`,
        name: 'Platform Admin',
        passwordHash: 'argon2-platform',
        role: 'PLATFORM_SUPER_ADMIN',
      },
    });

    await admin.tenant.createMany({
      data: [
        {
          id: tenantAId,
          cnpj: '11111111000191',
          name: 'Escritorio A',
          slug: `escritorio-a-${tenantAId.slice(0, 8)}`,
          planId,
        },
        {
          id: tenantBId,
          cnpj: '22222222000172',
          name: 'Escritorio B',
          slug: `escritorio-b-${tenantBId.slice(0, 8)}`,
          planId,
        },
      ],
    });

    await admin.tenantUser.createMany({
      data: [
        {
          id: userAId,
          tenantId: tenantAId,
          email: emailA,
          name: 'Owner A',
          role: 'TENANT_OWNER',
          passwordHash: 'argon2-hash-a',
          refreshTokenHash: refreshHashA,
        },
        {
          id: userBId,
          tenantId: tenantBId,
          email: emailB,
          name: 'Owner B',
          role: 'TENANT_OWNER',
          passwordHash: 'argon2-hash-b',
          inviteTokenHash: inviteHashB,
          inviteExpiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        },
      ],
    });

    await admin.client.createMany({
      data: [
        {
          id: clientAId,
          tenantId: tenantAId,
          cnpj: '33333333000153',
          razaoSocial: 'Cliente A LTDA',
          taxRegime: 'LUCRO_PRESUMIDO',
        },
        {
          id: clientBId,
          tenantId: tenantBId,
          cnpj: '44444444000134',
          razaoSocial: 'Cliente B LTDA',
          taxRegime: 'SIMPLES_NACIONAL',
        },
      ],
    });

    await admin.invoice.createMany({
      data: [
        {
          id: invoiceAId,
          tenantId: tenantAId,
          clientId: clientAId,
          accessKey44: '1'.repeat(44),
          docType: 'NFE',
          direction: 'OUTBOUND',
          competence: '2026-01',
          issuedAt: new Date('2026-01-15T12:00:00.000Z'),
          issuerCnpj: '33333333000153',
          totalAmountBrl: '100.00',
          r2XmlKey: 'xmls/a.xml',
        },
        {
          id: invoiceBId,
          tenantId: tenantBId,
          clientId: clientBId,
          accessKey44: '2'.repeat(44),
          docType: 'NFE',
          direction: 'OUTBOUND',
          competence: '2026-01',
          issuedAt: new Date('2026-01-16T12:00:00.000Z'),
          issuerCnpj: '44444444000134',
          totalAmountBrl: '200.00',
          r2XmlKey: 'xmls/b.xml',
        },
      ],
    });

    await admin.auditLog.createMany({
      data: [
        {
          id: auditAId,
          actorType: 'TENANT_USER',
          actorId: userAId,
          tenantId: tenantAId,
          action: 'LOGIN_SUCCESS',
        },
        {
          id: auditBId,
          actorType: 'TENANT_USER',
          actorId: userBId,
          tenantId: tenantBId,
          action: 'LOGIN_SUCCESS',
        },
        {
          id: auditGlobalId,
          actorType: 'SYSTEM',
          actorId: 'system',
          tenantId: null,
          action: 'PLATFORM_BOOT',
        },
      ],
    });
  });

  afterAll(async () => {
    await admin.auditLog.deleteMany({
      where: { id: { in: [auditAId, auditBId, auditGlobalId] } },
    });
    await admin.invoice.deleteMany({
      where: { id: { in: [invoiceAId, invoiceBId] } },
    });
    await admin.client.deleteMany({
      where: { id: { in: [clientAId, clientBId] } },
    });
    await admin.tenantUser.deleteMany({
      where: { id: { in: [userAId, userBId] } },
    });
    await admin.tenant.deleteMany({
      where: { id: { in: [tenantAId, tenantBId] } },
    });
    await admin.platformUser.deleteMany({ where: { id: platformUserId } });
    await admin.plan.deleteMany({ where: { id: { in: [planId, planBId] } } });

    await platform.$disconnect();
    await app.$disconnect();
    await admin.$disconnect();
  });

  it('confirma current_user = app_user e ausência de SUPERUSER/BYPASSRLS', async () => {
    const current = await app.$queryRaw<Array<{ current_user: string }>>`
      SELECT current_user
    `;
    expect(current[0]?.current_user).toBe('app_user');

    const rows = await app.$queryRaw<
      Array<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>
    >`
      SELECT rolname, rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname IN ('app_user', 'platform_user')
      ORDER BY rolname
    `;

    const appRole = rows.find((row) => row.rolname === 'app_user');
    const platformRole = rows.find((row) => row.rolname === 'platform_user');

    expect(appRole?.rolsuper).toBe(false);
    expect(appRole?.rolbypassrls).toBe(false);
    expect(platformRole?.rolsuper).toBe(false);
    expect(platformRole?.rolbypassrls).toBe(true);
  });

  it('Tenant A nunca lê registros do Tenant B sem filtro where', async () => {
    const rlsA = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantAId,
    });

    const [clients, invoices, audits, users] = await Promise.all([
      rlsA.client.findMany(),
      rlsA.invoice.findMany(),
      rlsA.auditLog.findMany(),
      rlsA.tenantUser.findMany(),
    ]);

    expect(clients.map((row) => row.id)).toEqual([clientAId]);
    expect(invoices.map((row) => row.id)).toEqual([invoiceAId]);
    expect(audits.map((row) => row.id)).toEqual([auditAId]);
    expect(users.map((row) => row.id)).toEqual([userAId]);
    expect(audits.some((row) => row.id === auditGlobalId)).toBe(false);
  });

  it('Tenant B nunca lê registros do Tenant A sem filtro where', async () => {
    const rlsB = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantBId,
    });

    const [clients, invoices, audits] = await Promise.all([
      rlsB.client.findMany(),
      rlsB.invoice.findMany(),
      rlsB.auditLog.findMany(),
    ]);

    expect(clients.map((row) => row.id)).toEqual([clientBId]);
    expect(invoices.map((row) => row.id)).toEqual([invoiceBId]);
    expect(audits.map((row) => row.id)).toEqual([auditBId]);
  });

  it('sem contexto de tenant, nenhuma linha operacional é retornada', async () => {
    const clients = await app.client.findMany();
    const invoices = await app.invoice.findMany();
    const audits = await app.auditLog.findMany();
    const usersByEmail = await app.tenantUser.findMany({
      where: { email: emailA },
    });

    expect(clients).toHaveLength(0);
    expect(invoices).toHaveLength(0);
    expect(audits).toHaveLength(0);
    expect(usersByEmail).toHaveLength(0);
  });

  it('WITH CHECK rejeita insert com tenant_id de outro tenant', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.client.create({
          data: {
            tenantId: tenantBId,
            cnpj: '55555555000115',
            razaoSocial: 'Intruso',
            taxRegime: 'MEI',
          },
        });
      }),
    ).rejects.toThrow();
  });

  it('B1: set_config(app.is_platform_admin=true) NÃO bypassa RLS como app_user', async () => {
    const leaked = await withTenantTransaction(app, tenantAId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'true', true)`;
      return tx.client.findMany();
    });

    expect(leaked.map((row) => row.id)).toEqual([clientAId]);
    expect(leaked.some((row) => row.id === clientBId)).toBe(false);

    const audits = await withTenantTransaction(app, tenantAId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'true', true)`;
      return tx.auditLog.findMany();
    });

    expect(audits.map((row) => row.id)).toEqual([auditAId]);
    expect(audits.some((row) => row.id === auditGlobalId)).toBe(false);
  });

  it('B2: app_user sem acesso a tabelas de plataforma / _prisma_migrations; plans/cache só leitura', async () => {
    await expect(app.platformUser.findMany()).rejects.toSatisfy(isPermissionDenied);
    await expect(app.supportImpersonation.findMany()).rejects.toSatisfy(
      isPermissionDenied,
    );
    await expect(app.crmLead.findMany()).rejects.toSatisfy(isPermissionDenied);
    await expect(app.crmNote.findMany()).rejects.toSatisfy(isPermissionDenied);

    await expect(
      app.$queryRaw`SELECT * FROM _prisma_migrations LIMIT 1`,
    ).rejects.toSatisfy(isPermissionDenied);

    const plans = await app.plan.findMany({ where: { id: planId } });
    expect(plans).toHaveLength(1);

    await expect(
      app.plan.create({
        data: {
          code: `blocked-${randomUUID().slice(0, 8)}`,
          name: 'Blocked',
          priceCents: 1,
          maxClients: 1,
          maxXmlsMonth: 1,
          maxAiCredits: 1,
        },
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(
      app.aiClassificationCache.create({
        data: {
          cacheHash: sha256(`blocked-${randomUUID()}`),
          ncm: '12345678',
          normalizedDescription: 'blocked',
          cfop: '5102',
          fiscalRuleVersionId: randomUUID(),
          responseJson: {},
          provider: 'OPENAI',
          model: 'gpt-test',
        },
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    // platform_user consegue ler tabelas de plataforma
    const platformUsers = await platform.platformUser.findMany({
      where: { id: platformUserId },
    });
    expect(platformUsers).toHaveLength(1);
  });

  it('B3: mesmo pg_backend_pid e rollback real; batch $transaction rejeitado', async () => {
    const rls = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantAId,
    });

    const rlsTx = rls as unknown as {
      $transaction: (arg: unknown) => Promise<unknown>;
    };

    await expect(rlsTx.$transaction([{ noop: true }])).rejects.toThrow(
      /Batch \$transaction/,
    );
    await expect(rlsTx.$transaction(['batch'])).rejects.toThrow(
      /Batch \$transaction/,
    );

    const pids = (await rls.$transaction(async (tx: unknown) => {
      const client = tx as Prisma.TransactionClient;
      const pid1 = await client.$queryRaw<Array<{ pg_backend_pid: number }>>`
        SELECT pg_backend_pid()
      `;
      const nested = await withTenantTransaction(
        app,
        tenantAId,
        async (inner) => {
          const pid2 = await inner.$queryRaw<Array<{ pg_backend_pid: number }>>`
            SELECT pg_backend_pid()
          `;
          return pid2[0]?.pg_backend_pid;
        },
      );
      return {
        outer: pid1[0]?.pg_backend_pid,
        nested,
      };
    })) as { outer: number | undefined; nested: number | undefined };

    expect(pids.outer).toBeTypeOf('number');
    expect(pids.nested).toBe(pids.outer);

    const markerCnpj = '66666666000196';
    await expect(
      rls.$transaction(async (tx: unknown) => {
        const client = tx as Prisma.TransactionClient;
        await client.client.create({
          data: {
            tenantId: tenantAId,
            cnpj: markerCnpj,
            razaoSocial: 'Rollback Marker',
            taxRegime: 'MEI',
          },
        });
        throw new Error('force-rollback');
      }),
    ).rejects.toThrow(/force-rollback/);

    const leftover = await admin.client.findMany({
      where: { tenantId: tenantAId, cnpj: markerCnpj },
    });
    expect(leftover).toHaveLength(0);
  });

  it('M2: app_user não pode DELETE nem UPDATE plan_id/status em tenants; UPDATE whitelisted ok', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.tenant.delete({ where: { id: tenantAId } });
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants
          SET plan_id = ${planBId}::uuid
          WHERE id = ${tenantAId}::uuid
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants
          SET status = 'SUSPENDED'
          WHERE id = ${tenantAId}::uuid
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    const renamed = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.tenant.update({
        where: { id: tenantAId },
        data: {
          name: 'Escritorio A Atualizado',
          openQueueEnabled: true,
          checkoutInProgressAt: new Date(),
          checkoutInProgressToken: 'lease-test',
        },
      });
    });

    expect(renamed.name).toBe('Escritorio A Atualizado');
    expect(renamed.openQueueEnabled).toBe(true);
    expect(renamed.checkoutInProgressToken).toBe('lease-test');
    expect(renamed.checkoutInProgressAt).toBeTruthy();
    expect(renamed.planId).toBe(planId);
    expect(renamed.status).toBe('TRIAL');
  });

  it('UPDATE/DELETE cross-tenant são bloqueados', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.client.update({
          where: { id: clientBId },
          data: { razaoSocial: 'Hijacked' },
        });
      }),
    ).rejects.toThrow();

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.client.delete({ where: { id: clientBId } });
      }),
    ).rejects.toThrow();

    const stillThere = await admin.client.findUnique({ where: { id: clientBId } });
    expect(stillThere?.razaoSocial).toBe('Cliente B LTDA');
  });

  it('concorrência no pool entre Tenant A e B sem vazamento de contexto', async () => {
    const rlsA = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantAId,
    });
    const rlsB = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantBId,
    });

    const rounds = await Promise.all(
      Array.from({ length: 12 }, async (_, index) => {
        if (index % 2 === 0) {
          const rows = await rlsA.client.findMany();
          return { tenant: 'A', ids: rows.map((row) => row.id) };
        }
        const rows = await rlsB.client.findMany();
        return { tenant: 'B', ids: rows.map((row) => row.id) };
      }),
    );

    for (const round of rounds) {
      if (round.tenant === 'A') {
        expect(round.ids).toEqual([clientAId]);
      } else {
        expect(round.ids).toEqual([clientBId]);
      }
    }
  });

  it('rejeita client RLS de outro tenant dentro da mesma AsyncLocalStorage', async () => {
    const rlsA = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantAId,
    });
    const rlsB = createRlsPrismaClient(app, {
      mode: 'TENANT',
      tenantId: tenantBId,
    });

    await expect(
      rlsA.$transaction(async () => {
        await rlsB.client.findMany();
      }),
    ).rejects.toThrow(/RLS tenant mismatch/);

    await expect(
      withTenantTransaction(app, tenantAId, async () => {
        return withTenantTransaction(app, tenantBId, async (tx) => {
          return tx.client.findMany();
        });
      }),
    ).rejects.toThrow(/RLS tenant mismatch/);
  });

  it('UPDATE e DELETE em audit_logs são bloqueados para app_user; INSERT continua permitido', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.auditLog.update({
          where: { id: auditAId },
          data: { action: 'TAMPERED' },
        });
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.auditLog.delete({
          where: { id: auditAId },
        });
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    const inserted = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.auditLog.create({
        data: {
          actorType: 'TENANT_USER',
          actorId: userAId,
          tenantId: tenantAId,
          action: 'LOGIN_SUCCESS',
        },
      });
    });

    expect(inserted.tenantId).toBe(tenantAId);
    await admin.auditLog.deleteMany({ where: { id: inserted.id } });
  });

  it('funções SECURITY DEFINER de login/refresh/invite funcionam com app_user', async () => {
    const byEmail = await app.$queryRaw<
      Array<{
        id: string;
        tenant_id: string;
        password_hash: string | null;
        role: string;
        status: string;
      }>
    >`SELECT * FROM auth_lookup_tenant_user_by_email(${emailA})`;

    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]?.id).toBe(userAId);
    expect(byEmail[0]?.tenant_id).toBe(tenantAId);
    expect(byEmail[0]?.role).toBe('TENANT_OWNER');
    expect(byEmail[0]?.status).toBe('ACTIVE');

    const byRefresh = await app.$queryRaw<
      Array<{
        id: string;
        tenant_id: string;
        email: string;
        role: string;
        status: string;
      }>
    >`SELECT * FROM auth_lookup_tenant_user_by_refresh_token_hash(${refreshHashA})`;

    expect(byRefresh).toHaveLength(1);
    expect(byRefresh[0]?.id).toBe(userAId);
    expect(byRefresh[0]?.email).toBe(emailA);

    const byInvite = await app.$queryRaw<
      Array<{
        id: string;
        tenant_id: string;
        email: string;
        role: string;
        invite_expires_at: Date | null;
        status: string;
      }>
    >`SELECT * FROM auth_lookup_tenant_user_by_invite_token_hash(${inviteHashB})`;

    expect(byInvite).toHaveLength(1);
    expect(byInvite[0]?.id).toBe(userBId);
    expect(byInvite[0]?.tenant_id).toBe(tenantBId);
    expect(byInvite[0]?.email).toBe(emailB);
  });

  it('platform_user (BYPASSRLS) lê logs dos dois tenants e o log global', async () => {
    const audits = await platform.auditLog.findMany({
      where: { id: { in: [auditAId, auditBId, auditGlobalId] } },
    });

    expect(audits.map((row) => row.id).sort()).toEqual(
      [auditAId, auditBId, auditGlobalId].sort(),
    );
  });

  it('CA-69.24 — app_user não altera tenants.status/plan_id; billing_webhook_events é só platform', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants SET status = 'SUSPENDED' WHERE id = CAST(${tenantAId} AS uuid)
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants SET plan_id = CAST(${planBId} AS uuid) WHERE id = CAST(${tenantAId} AS uuid)
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await expect(app.billingWebhookEvent.findMany()).rejects.toSatisfy(
      isPermissionDenied,
    );

    const eventId = randomUUID();
    const created = await platform.billingWebhookEvent.create({
      data: {
        id: eventId,
        asaasEventId: `evt-rls-${eventId.slice(0, 8)}`,
        eventType: 'PAYMENT_CONFIRMED',
        payloadJson: { id: 'x' },
        status: 'RECEIVED',
      },
    });
    expect(created.id).toBe(eventId);
    await platform.billingWebhookEvent.deleteMany({ where: { id: eventId } }).catch(async () => {
      // platform_user não tem DELETE — limpa via admin
      await admin.billingWebhookEvent.deleteMany({ where: { id: eventId } });
    });
  });

  it('app_user não altera tenants.suspended_* (fora do GRANT UPDATE) — #70', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants
          SET suspended_reason = 'MANUAL', suspended_at = NOW()
          WHERE id = CAST(${tenantAId} AS uuid)
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    await platform.tenant.update({
      where: { id: tenantAId },
      data: {
        status: 'SUSPENDED',
        suspendedReason: 'MANUAL',
        suspendedAt: new Date(),
      },
    });
    const row = await admin.tenant.findUnique({ where: { id: tenantAId } });
    expect(row?.suspendedReason).toBe('MANUAL');

    await admin.tenant.update({
      where: { id: tenantAId },
      data: {
        status: 'TRIAL',
        suspendedReason: null,
        suspendedAt: null,
        suspendedBy: null,
      },
    });
  });

  it('app_user não altera tenants.limit_overrides_json (fora do GRANT UPDATE)', async () => {
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.$executeRaw`
          UPDATE tenants
          SET limit_overrides_json = '{"maxClients": 1}'::jsonb
          WHERE id = CAST(${tenantAId} AS uuid)
        `;
      }),
    ).rejects.toSatisfy(isPermissionDenied);

    // platform_user pode gravar
    await platform.tenant.update({
      where: { id: tenantAId },
      data: { limitOverridesJson: { maxClients: 33 } },
    });
    const row = await admin.tenant.findUnique({ where: { id: tenantAId } });
    expect(row?.limitOverridesJson).toEqual({ maxClients: 33 });

    // Isolamento: tenant B não vê dados de A via SELECT RLS
    const seenB = await withTenantTransaction(app, tenantBId, async (tx) => {
      return tx.tenant.findMany();
    });
    expect(seenB.map((t) => t.id)).toEqual([tenantBId]);
    expect(seenB[0]?.limitOverridesJson ?? null).toBeNull();

    await admin.tenant.update({
      where: { id: tenantAId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('migração de dados: copia override da assinatura mais recente para o tenant', async () => {
    const older = { maxClients: 1 };
    const newer = { maxClients: 77, maxXmlsMonth: 500 };
    await admin.subscription.create({
      data: {
        tenantId: tenantAId,
        planId,
        status: 'CANCELED',
        overrideLimitsJson: older,
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      },
    });
    await admin.subscription.create({
      data: {
        tenantId: tenantAId,
        planId,
        status: 'ACTIVE',
        overrideLimitsJson: newer,
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
      },
    });
    await admin.tenant.update({
      where: { id: tenantAId },
      data: { limitOverridesJson: Prisma.DbNull },
    });

    // Mesmo SQL da migration 20261231000002_tenant_limit_overrides
    await admin.$executeRawUnsafe(`
      UPDATE tenants t
      SET limit_overrides_json = s.override_limits_json
      FROM (
        SELECT DISTINCT ON (tenant_id)
          tenant_id,
          override_limits_json
        FROM subscriptions
        ORDER BY tenant_id, created_at DESC
      ) s
      WHERE s.tenant_id = t.id
        AND s.override_limits_json IS NOT NULL
        AND t.id = '${tenantAId}'::uuid
    `);

    const migrated = await admin.tenant.findUnique({
      where: { id: tenantAId },
    });
    expect(migrated?.limitOverridesJson).toEqual(newer);

    await admin.subscription.deleteMany({ where: { tenantId: tenantAId } });
    await admin.tenant.update({
      where: { id: tenantAId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('CA-67.37 — auth_lookup_api_key_by_hash devolve só campos estreitos', async () => {
    const keyId = randomUUID();
    const rawKey = `fp_live_abcdefgh_${'a'.repeat(43)}`;
    const keyHash = sha256(rawKey);
    await admin.apiKey.create({
      data: {
        id: keyId,
        tenantId: tenantAId,
        name: 'RLS lookup',
        keyPrefix: 'fp_live_abcdefgh',
        keyHash,
        scopes: ['audits:read'],
        rateLimitRpm: 120,
        createdBy: userAId,
      },
    });

    const rows = await app.$queryRaw<
      Array<{
        id: string;
        tenant_id: string;
        scopes: string[];
        rate_limit_rpm: number;
        revoked_at: Date | null;
        key_hash?: string;
      }>
    >`SELECT * FROM auth_lookup_api_key_by_hash(${keyHash})`;

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(keyId);
    expect(rows[0]?.tenant_id).toBe(tenantAId);
    expect(rows[0]?.scopes).toEqual(['audits:read']);
    expect(rows[0]?.rate_limit_rpm).toBe(120);
    expect(rows[0]?.revoked_at).toBeNull();
    expect(rows[0]?.key_hash).toBeUndefined();
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      ['id', 'rate_limit_rpm', 'revoked_at', 'scopes', 'tenant_id'].sort(),
    );

    await admin.apiKey.deleteMany({ where: { id: keyId } });
  });

  it('CA-67.36 — api_keys isoladas entre tenants sob RLS', async () => {
    const keyA = randomUUID();
    const keyB = randomUUID();
    await admin.apiKey.createMany({
      data: [
        {
          id: keyA,
          tenantId: tenantAId,
          name: 'A',
          keyPrefix: 'fp_live_aaaaaaa1',
          keyHash: sha256('key-a'),
          scopes: ['audits:read'],
          createdBy: userAId,
        },
        {
          id: keyB,
          tenantId: tenantBId,
          name: 'B',
          keyPrefix: 'fp_live_bbbbbbb1',
          keyHash: sha256('key-b'),
          scopes: ['audits:write'],
          createdBy: userBId,
        },
      ],
    });

    const seenA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.apiKey.findMany({ where: { tenantId: tenantAId } });
    });
    expect(seenA.map((k) => k.id)).toEqual([keyA]);

    const cross = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.apiKey.findFirst({ where: { id: keyB } });
    });
    expect(cross).toBeNull();

    await admin.apiKey.deleteMany({ where: { id: { in: [keyA, keyB] } } });
  });

  it('CA-69.52 — assinaturas isoladas entre tenants sob RLS', async () => {
    const subA = await admin.subscription.create({
      data: {
        tenantId: tenantAId,
        planId,
        status: 'ACTIVE',
        asaasCustomerId: `cus-a-${tenantAId.slice(0, 8)}`,
        asaasSubId: `sub-a-${tenantAId.slice(0, 8)}`,
      },
    });
    const subB = await admin.subscription.create({
      data: {
        tenantId: tenantBId,
        planId: planBId,
        status: 'ACTIVE',
        asaasCustomerId: `cus-b-${tenantBId.slice(0, 8)}`,
        asaasSubId: `sub-b-${tenantBId.slice(0, 8)}`,
      },
    });

    const seenA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.subscription.findMany({ where: { tenantId: tenantAId } });
    });
    expect(seenA.map((s) => s.id)).toEqual([subA.id]);

    const seenB = await withTenantTransaction(app, tenantBId, async (tx) => {
      return tx.subscription.findMany();
    });
    expect(seenB.map((s) => s.id)).toEqual([subB.id]);

    await admin.subscription.deleteMany({
      where: { id: { in: [subA.id, subB.id] } },
    });
  });

  it('#72 — ai_usage_logs isolados entre tenants sob RLS (Sprint 5 / uso)', async () => {
    const logA = await admin.aiUsageLog.create({
      data: {
        tenantId: tenantAId,
        clientId: clientAId,
        userId: userAId,
        feature: 'CLASSIFY_CCLASSTRIB',
        provider: 'OPENAI',
        model: 'gpt-test',
        tokensIn: 10,
        tokensOut: 5,
        credits: 1,
        cacheHit: false,
        latencyMs: 12,
      },
    });
    const logB = await admin.aiUsageLog.create({
      data: {
        tenantId: tenantBId,
        clientId: clientBId,
        userId: userBId,
        feature: 'EXPLAIN_FINDING',
        provider: 'ANTHROPIC',
        model: 'claude-test',
        tokensIn: 20,
        tokensOut: 8,
        credits: 2,
        cacheHit: true,
        latencyMs: 30,
      },
    });

    const seenA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.aiUsageLog.findMany();
    });
    expect(seenA.map((r) => r.id)).toEqual([logA.id]);

    const cross = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.aiUsageLog.findFirst({ where: { id: logB.id } });
    });
    expect(cross).toBeNull();

    const countB = await withTenantTransaction(app, tenantBId, async (tx) => {
      return tx.aiUsageLog.count();
    });
    expect(countB).toBe(1);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.aiUsageLog.create({
          data: {
            tenantId: tenantBId,
            feature: 'CLASSIFY_CCLASSTRIB',
            provider: 'OPENAI',
            model: 'cross',
            tokensIn: 1,
            tokensOut: 1,
            credits: 1,
            cacheHit: false,
            latencyMs: 1,
          },
        });
      }),
    ).rejects.toThrow();

    await admin.aiUsageLog.deleteMany({
      where: { id: { in: [logA.id, logB.id] } },
    });
  });

  it('#72 — checkout_in_progress_* gravável pelo próprio tenant; isolado na leitura', async () => {
    await withTenantTransaction(app, tenantAId, async (tx) => {
      await tx.tenant.update({
        where: { id: tenantAId },
        data: {
          checkoutInProgressAt: new Date('2026-12-31T12:00:00.000Z'),
          checkoutInProgressToken: 'lease-a',
        },
      });
    });

    const seenA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.tenant.findUnique({
        where: { id: tenantAId },
        select: {
          checkoutInProgressToken: true,
          checkoutInProgressAt: true,
        },
      });
    });
    expect(seenA?.checkoutInProgressToken).toBe('lease-a');

    const seenB = await withTenantTransaction(app, tenantBId, async (tx) => {
      return tx.tenant.findMany({
        select: { id: true, checkoutInProgressToken: true },
      });
    });
    expect(seenB.map((t) => t.id)).toEqual([tenantBId]);
    expect(seenB[0]?.checkoutInProgressToken).toBeNull();

    await admin.tenant.update({
      where: { id: tenantAId },
      data: {
        checkoutInProgressAt: null,
        checkoutInProgressToken: null,
      },
    });
  });

  it('#72 — reports e xml_batches isolados; app_user não conta linhas do outro tenant', async () => {
    const fiscalRuleVersionId = randomUUID();
    await admin.fiscalRuleVersion.create({
      data: {
        id: fiscalRuleVersionId,
        rtcRegularVersion: '1.0.0',
        rtcSimplesVersion: '1.0.0',
        cclasstribDate: new Date('2026-01-01'),
        siscomexNcmDate: new Date('2026-01-01'),
        checksumSha256: `checksum-rls-${fiscalRuleVersionId.slice(0, 8)}`,
        isActive: false,
        deployedAt: new Date(),
      },
    });

    const batchA = await admin.xmlBatch.create({
      data: {
        tenantId: tenantAId,
        clientId: clientAId,
        source: 'PUBLIC_API',
        status: 'COMPLETED',
        competence: '2026-01',
        totalFiles: 2,
        processedFiles: 2,
        r2ArchiveKey: `a/${tenantAId}/archive.xml`,
      },
    });
    const batchB = await admin.xmlBatch.create({
      data: {
        tenantId: tenantBId,
        clientId: clientBId,
        source: 'UPLOAD_ZIP',
        status: 'COMPLETED',
        competence: '2026-01',
        totalFiles: 5,
        processedFiles: 5,
        r2ArchiveKey: `b/${tenantBId}/archive.zip`,
      },
    });

    const reportA = await admin.report.create({
      data: {
        tenantId: tenantAId,
        clientId: clientAId,
        competence: '2026-01',
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Relatório A',
        r2FileKey: `reports/${tenantAId}/a.pdf`,
        fiscalRuleVersionId,
        generatedBy: userAId,
        deliveryStatus: 'GENERATED',
      },
    });
    const reportB = await admin.report.create({
      data: {
        tenantId: tenantBId,
        clientId: clientBId,
        competence: '2026-01',
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Relatório B',
        r2FileKey: `reports/${tenantBId}/b.pdf`,
        fiscalRuleVersionId,
        generatedBy: userBId,
        deliveryStatus: 'GENERATED',
      },
    });

    const seenReportsA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.report.findMany();
    });
    expect(seenReportsA.map((r) => r.id)).toEqual([reportA.id]);

    const crossReport = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.report.findFirst({ where: { id: reportB.id } });
    });
    expect(crossReport).toBeNull();

    const countBatchesA = await withTenantTransaction(app, tenantAId, async (tx) => {
      return tx.xmlBatch.count();
    });
    expect(countBatchesA).toBe(1);

    const countBatchesB = await withTenantTransaction(app, tenantBId, async (tx) => {
      return tx.xmlBatch.count();
    });
    expect(countBatchesB).toBe(1);

    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.report.create({
          data: {
            tenantId: tenantBId,
            clientId: clientBId,
            competence: '2026-01',
            type: 'APURACAO_ASSISTIDA_PDF',
            title: 'Cross write',
            r2FileKey: `reports/cross.pdf`,
            fiscalRuleVersionId,
            generatedBy: userAId,
          },
        });
      }),
    ).rejects.toThrow();

    // UPDATE cross-tenant: RLS filtra a linha (Prisma P2025) — não altera B.
    await expect(
      withTenantTransaction(app, tenantAId, async (tx) => {
        await tx.xmlBatch.update({
          where: { id: batchB.id },
          data: { totalFiles: 99 },
        });
      }),
    ).rejects.toThrow();
    const batchBAfter = await admin.xmlBatch.findUnique({
      where: { id: batchB.id },
    });
    expect(batchBAfter?.totalFiles).toBe(5);

    await admin.report.deleteMany({
      where: { id: { in: [reportA.id, reportB.id] } },
    });
    await admin.xmlBatch.deleteMany({
      where: { id: { in: [batchA.id, batchB.id] } },
    });
    await admin.fiscalRuleVersion.delete({ where: { id: fiscalRuleVersionId } });
  });
});
