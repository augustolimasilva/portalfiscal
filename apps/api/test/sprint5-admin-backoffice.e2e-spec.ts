import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { generateSecret, generateSync } from 'otplib';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { PlatformPrismaService } from '../src/common/prisma/platform-prisma.service';
import { BATCH_STUCK_THRESHOLD_MS } from '../src/modules/admin-crm/admin-batch-reprocess';
import {
  ASAAS_BILLING_ADAPTER,
  MockAsaasBillingAdapter,
} from '../src/modules/billing/asaas-billing.adapter';
import { BillingWebhookService } from '../src/modules/billing/billing-webhook.service';
import { cookieHeader, mergeCookies, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios',
  );
}

describe('Sprint 5 Backoffice E2E (#70)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let crypto: CryptoService;
  let webhookService: BillingWebhookService;
  let asaas: MockAsaasBillingAdapter;

  const suffix = randomUUID().slice(0, 8);
  const password = 'SenhaForte10!';
  const webhookToken = `admin70-webhook-${suffix}`;
  const ownerEmail = `admin70-owner-${suffix}@example.com`;
  const superEmail = `admin70-super-${suffix}@example.com`;
  const supportEmail = `admin70-support-${suffix}@example.com`;
  const salesEmail = `admin70-sales-${suffix}@example.com`;

  let tenantId = '';
  let clientId = '';
  let planStarterId = '';
  let ownerCookies: Record<string, string> = {};
  let superCookies: Record<string, string> = {};
  let supportCookies: Record<string, string> = {};
  let salesCookies: Record<string, string> = {};
  let superUserId = '';
  let supportUserId = '';
  let salesUserId = '';
  let totpSuper = '';
  let totpSupport = '';
  let totpSales = '';

  async function loginPlatform(email: string, secret: string) {
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email, password })
      .expect(201);
    const code = generateSync({ secret });
    const verify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: login.body.challengeToken, code })
      .expect(201);
    return parseCookies(verify);
  }

  beforeAll(async () => {
    process.env.ENCRYPTION_MASTER_KEY =
      process.env.ENCRYPTION_MASTER_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.JWT_TENANT_ACCESS_SECRET =
      process.env.JWT_TENANT_ACCESS_SECRET ?? 'a'.repeat(64);
    process.env.JWT_TENANT_REFRESH_SECRET =
      process.env.JWT_TENANT_REFRESH_SECRET ?? 'b'.repeat(64);
    process.env.JWT_PLATFORM_ACCESS_SECRET =
      process.env.JWT_PLATFORM_ACCESS_SECRET ?? 'c'.repeat(64);
    process.env.JWT_PLATFORM_REFRESH_SECRET =
      process.env.JWT_PLATFORM_REFRESH_SECRET ?? 'd'.repeat(64);
    process.env.STORAGE_MODE = 'local';
    process.env.LOCAL_STORAGE_ROOT =
      process.env.LOCAL_STORAGE_ROOT ?? `/tmp/saas-fiscal-admin70-${suffix}`;
    process.env.ASAAS_MODE = 'mock';
    process.env.ASAAS_WEBHOOK_TOKEN = webhookToken;
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';

    admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
    await admin.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    crypto = app.get(CryptoService);
    webhookService = app.get(BillingWebhookService);
    asaas = app.get(ASAAS_BILLING_ADAPTER) as MockAsaasBillingAdapter;

    const starter = await admin.plan.findFirst({
      where: { code: 'starter', active: true },
    });
    if (!starter) throw new Error('Plano starter ausente');
    planStarterId = starter.id;

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    totpSuper = generateSecret();
    totpSupport = generateSecret();
    totpSales = generateSecret();

    const superUser = await admin.platformUser.create({
      data: {
        email: superEmail,
        name: 'Super Admin 70',
        passwordHash,
        role: 'PLATFORM_SUPER_ADMIN',
        totpSecretEnc: crypto.encrypt(totpSuper),
        totpEnabled: true,
      },
    });
    superUserId = superUser.id;

    const supportUser = await admin.platformUser.create({
      data: {
        email: supportEmail,
        name: 'Support 70',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
        totpSecretEnc: crypto.encrypt(totpSupport),
        totpEnabled: true,
      },
    });
    supportUserId = supportUser.id;

    const salesUser = await admin.platformUser.create({
      data: {
        email: salesEmail,
        name: 'Sales 70',
        passwordHash,
        role: 'PLATFORM_SALES_CS',
        totpSecretEnc: crypto.encrypt(totpSales),
        totpEnabled: true,
      },
    });
    salesUserId = salesUser.id;

    const tenant = await admin.tenant.create({
      data: {
        cnpj: `2${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Admin70 Office ${suffix}`,
        slug: `admin70-${suffix}`,
        planId: planStarterId,
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        users: {
          create: {
            email: ownerEmail,
            name: 'Owner 70',
            role: 'TENANT_OWNER',
            passwordHash,
            emailVerifiedAt: new Date(),
            active: true,
          },
        },
      },
    });
    tenantId = tenant.id;

    const client = await admin.client.create({
      data: {
        tenantId,
        cnpj: `3${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        razaoSocial: `Cliente RF24 ${suffix}`,
        establishmentType: 'MATRIZ',
        taxRegime: 'SIMPLES_NACIONAL',
      },
    });
    clientId = client.id;

    const loginOwner = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password })
      .expect(201);
    ownerCookies = parseCookies(loginOwner);

    superCookies = await loginPlatform(superEmail, totpSuper);
    supportCookies = await loginPlatform(supportEmail, totpSupport);
    salesCookies = await loginPlatform(salesEmail, totpSales);
  });

  async function waitWebhookEvent(asaasEventId: string) {
    for (let i = 0; i < 40; i += 1) {
      const row = await admin.billingWebhookEvent.findUnique({
        where: { asaasEventId },
      });
      if (
        row &&
        (row.status === 'PROCESSED' ||
          row.status === 'IGNORED' ||
          row.status === 'FAILED')
      ) {
        return row;
      }
      await webhookService.processEvent(asaasEventId);
      await new Promise((r) => setTimeout(r, 50));
    }
    return admin.billingWebhookEvent.findUnique({ where: { asaasEventId } });
  }

  afterAll(async () => {
    if (tenantId) {
      await admin.billingWebhookEvent.deleteMany({ where: { tenantId } });
      await admin.auditLog.deleteMany({ where: { tenantId } });
      await admin.xmlBatch.deleteMany({ where: { tenantId } });
      await admin.captureJob.deleteMany({ where: { tenantId } });
      await admin.aiUsageLog.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.client.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    await admin.plan.deleteMany({
      where: { code: { startsWith: `admin70-${suffix}` } },
    });
    await admin.platformUser.deleteMany({
      where: { email: { in: [superEmail, supportEmail, salesEmail] } },
    });
    await admin.auditLog.deleteMany({
      where: {
        actorId: { in: [superUserId, supportUserId, salesUserId] },
      },
    });
    await app.close();
    await admin.$disconnect();
  });

  it('CA-70.2 token de escritório é rejeitado em /api/admin/*', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/admin/dashboard')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(403);
    expect(res.body.code).toBe(ErrorCodes.AUTH_CROSS_REALM);
  });

  it('CA-70.4 PLATFORM_SALES_CS vê dashboard com MRR e tenants', async () => {
    const dash = await request(app.getHttpServer())
      .get('/api/admin/dashboard')
      .set('Cookie', cookieHeader(salesCookies))
      .expect(200);
    expect(dash.body.mrrCents).toBeTypeOf('number');
    expect(dash.body.tenants).toBeTruthy();

    const tenants = await request(app.getHttpServer())
      .get('/api/admin/tenants')
      .set('Cookie', cookieHeader(salesCookies))
      .expect(200);
    expect(Array.isArray(tenants.body.data)).toBe(true);
  });

  it('CA-70.5 SALES_CS recebe 403 nas rotas restritas', async () => {
    const patch = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(salesCookies))
      .send({ limits: { maxClients: 1 }, reason: 'motivo longo ok' })
      .expect(403);
    expect(patch.body.code).toBe(ErrorCodes.AUTH_FORBIDDEN);

    await request(app.getHttpServer())
      .get('/api/admin/establishments/processing')
      .set('Cookie', cookieHeader(salesCookies))
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Cookie', cookieHeader(salesCookies))
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/admin/plans')
      .set('Cookie', cookieHeader(salesCookies))
      .send({
        code: `admin70-${suffix}-x`,
        name: 'X',
        priceCents: 1,
        maxClients: 1,
        maxXmlsMonth: 1,
        maxAiCredits: 1,
      })
      .expect(403);
  });

  it('CA-70.6 SUPPORT sem override/catálogo; com RF-24 e auditoria', async () => {
    await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(supportCookies))
      .send({ limits: { maxClients: 2 }, reason: 'motivo longo ok' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/admin/dashboard')
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/admin/establishments/processing')
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);
  });

  it('CA-70.18/20/21 override em trial sem assinatura e remoção', async () => {
    const patched = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({
        limits: { maxClients: 7, maxAiCredits: 11 },
        reason: 'Cortesia trial sem assinatura',
      })
      .expect(200);

    expect(patched.body.effectiveLimits.maxClients).toBe(7);
    expect(patched.body.effectiveLimits.overridden).toBe(true);

    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);
    expect(me.body.quotas.clientsMax).toBe(7);
    expect(me.body.quotas.overridden).toBe(true);

    const removed = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ limits: null, reason: 'Remove override trial' })
      .expect(200);
    expect(removed.body.effectiveLimits.overridden).toBe(false);

    const audit = await admin.auditLog.findMany({
      where: {
        tenantId,
        action: {
          in: ['TENANT_LIMITS_OVERRIDDEN', 'TENANT_LIMITS_OVERRIDE_REMOVED'],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 2,
    });
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(audit[0]?.actorType).toBe('PLATFORM_USER');
  });

  it('CA-70.25/27/29 suspensão, reativação e CANCELED pelo SUPER_ADMIN', async () => {
    await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ status: 'SUSPENDED', reason: 'Suspensão manual de teste' })
      .expect(200);

    const suspended = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(suspended?.status).toBe('SUSPENDED');
    expect(suspended?.suspendedReason).toBe('MANUAL');

    // Sem assinatura → reativação de SUSPENDED vai para TRIAL
    const fromSuspended = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ status: 'ACTIVE', reason: 'Reativa após diagnóstico' })
      .expect(200);
    expect(fromSuspended.body.status).toBe('TRIAL');

    // Suspender CANCELED → 409
    await admin.tenant.update({
      where: { id: tenantId },
      data: {
        status: 'CANCELED',
        suspendedReason: null,
        suspendedAt: null,
        suspendedBy: null,
      },
    });
    const suspendCanceled = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ status: 'SUSPENDED', reason: 'Tentativa inválida de suspender cancelado' })
      .expect(409);
    expect(suspendCanceled.body.code).toBe(
      ErrorCodes.TENANT_STATUS_TRANSITION_INVALID,
    );

    // Reativação de CANCELED sem assinatura vigente → TRIAL + requiresNewCheckout
    const reactivated = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ status: 'ACTIVE', reason: 'Reativação de cancelado no backoffice' })
      .expect(200);
    expect(reactivated.body.status).toBe('TRIAL');
    expect(reactivated.body.requiresNewCheckout).toBe(true);
    expect(reactivated.body.trialEndsAt).toBeTruthy();

    const log = await admin.auditLog.findFirst({
      where: { tenantId, action: 'TENANT_REACTIVATED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log?.actorType).toBe('PLATFORM_USER');
    const payload = log?.payloadJson as {
      before?: { status?: string };
      after?: { status?: string };
      requiresNewCheckout?: boolean;
      reason?: string;
    };
    expect(payload.before?.status).toBe('CANCELED');
    expect(payload.after?.status).toBe('TRIAL');
    expect(payload.requiresNewCheckout).toBe(true);
    expect(payload.reason).toContain('Reativação');

    // Com assinatura ACTIVE vigente, destino = ACTIVE
    const activeSub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'ACTIVE',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'CANCELED' },
    });
    const reactivatedActive = await request(app.getHttpServer())
      .patch(`/api/admin/tenants/${tenantId}/plan`)
      .set('Cookie', cookieHeader(superCookies))
      .send({ status: 'ACTIVE', reason: 'Reativa cancelado com assinatura ACTIVE' })
      .expect(200);
    expect(reactivatedActive.body.status).toBe('ACTIVE');
    expect(reactivatedActive.body.requiresNewCheckout).toBe(false);

    await admin.subscription.delete({ where: { id: activeSub.id } });
  });

  it('CA-70.32/33 catálogo de planos', async () => {
    const code = `admin70-${suffix}-pro`;
    const created = await request(app.getHttpServer())
      .post('/api/admin/plans')
      .set('Cookie', cookieHeader(superCookies))
      .send({
        code,
        name: 'Pro Admin70',
        priceCents: 25900,
        maxClients: 40,
        maxXmlsMonth: 4000,
        maxAiCredits: 400,
        active: true,
      })
      .expect(201);

    expect(created.body.code).toBe(code);

    await request(app.getHttpServer())
      .post(`/api/admin/plans/${created.body.id}/deactivate`)
      .set('Cookie', cookieHeader(supportCookies))
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/admin/plans/${created.body.id}/deactivate`)
      .set('Cookie', cookieHeader(superCookies))
      .expect(200);

    const billing = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);
    expect(
      (billing.body.availablePlans as Array<{ code: string }>).some(
        (p) => p.code === code,
      ),
    ).toBe(false);
  });

  it('CA-70.36–44 RF-24 filtros e paginação', async () => {
    const archiveKey = `${tenantId}/${clientId}/2026-12/${randomUUID()}/archive.xml`;
    const root = process.env.LOCAL_STORAGE_ROOT!;
    const bucket = process.env.S3_BUCKET_XMLS ?? 'fiscal-xmls';
    const full = path.join(root, bucket, archiveKey);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, '<nfe>ok</nfe>');

    const oldBatch = await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'SIEG',
        status: 'COMPLETED',
        competence: '2026-11',
        totalFiles: 1,
        processedFiles: 1,
        r2ArchiveKey: archiveKey,
        avgRtcLatencyMs: 100,
        createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
      },
    });

    const lastBatch = await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'PUBLIC_API',
        status: 'PARTIAL_ERROR',
        competence: '2026-12',
        totalFiles: 2,
        processedFiles: 2,
        failedFiles: 1,
        r2ArchiveKey: archiveKey,
        avgRtcLatencyMs: 220,
        errorSummary: 'falha parcial',
      },
    });

    await admin.aiUsageLog.create({
      data: {
        tenantId,
        clientId,
        feature: 'CLASSIFY_CCLASSTRIB',
        provider: 'OPENAI',
        model: 'mock',
        credits: 3,
      },
    });

    const list = await request(app.getHttpServer())
      .get('/api/admin/establishments/processing')
      .query({
        tenantId,
        source: 'PUBLIC_API',
        status: 'PARTIAL_ERROR',
        pageSize: 25,
      })
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);

    const item = (list.body.data as Array<Record<string, unknown>>).find(
      (row) => row.clientId === clientId,
    );
    expect(item).toBeTruthy();
    expect(item?.captureSource).toBe('PUBLIC_API');
    expect(item?.lastBatchId).toBe(lastBatch.id);
    expect(item?.queueErrorsCount).toBeGreaterThanOrEqual(1);
    expect(item?.aiCreditsMonth).toBeGreaterThanOrEqual(3);

    const bad = await request(app.getHttpServer())
      .get('/api/admin/establishments/processing')
      .query({ pageSize: 101 })
      .set('Cookie', cookieHeader(supportCookies))
      .expect(400);
    expect(bad.body.code).toBe(ErrorCodes.VALIDATION_FAILED);

    const errors = await request(app.getHttpServer())
      .get(`/api/admin/establishments/${clientId}/errors`)
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);
    expect(
      (errors.body.data as Array<{ kind: string }>).some(
        (e) => e.kind === 'BATCH',
      ),
    ).toBe(true);

    // limpa lote antigo da fixture (último permanece para reprocess)
    await admin.xmlBatch.delete({ where: { id: oldBatch.id } });
  });

  it('CA-70.47/50/51 reprocessamento elegível e COMPLETED', async () => {
    const batch = await admin.xmlBatch.findFirst({
      where: { tenantId, clientId, status: 'PARTIAL_ERROR' },
    });
    expect(batch).toBeTruthy();

    const ok = await request(app.getHttpServer())
      .post(`/api/admin/batches/${batch!.id}/reprocess`)
      .set('Cookie', cookieHeader(supportCookies))
      .expect(200);
    expect(ok.body.status).toBe('QUEUED');

    const audit = await admin.auditLog.findFirst({
      where: { action: 'BATCH_REPROCESSED', targetId: batch!.id },
    });
    expect(audit?.actorType).toBe('PLATFORM_USER');
    expect(audit?.tenantId).toBe(tenantId);

    const completed = await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'UPLOAD_XML',
        status: 'COMPLETED',
        competence: '2026-12',
        totalFiles: 1,
        processedFiles: 1,
        r2ArchiveKey: batch!.r2ArchiveKey,
      },
    });

    const denied = await request(app.getHttpServer())
      .post(`/api/admin/batches/${completed.id}/reprocess`)
      .set('Cookie', cookieHeader(supportCookies))
      .expect(409);
    expect(denied.body.code).toBe(ErrorCodes.BATCH_NOT_REPROCESSABLE);

    const noFile = await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'UPLOAD_ZIP',
        status: 'FAILED',
        competence: '2026-12',
        totalFiles: 1,
        r2ArchiveKey: null,
      },
    });
    const missing = await request(app.getHttpServer())
      .post(`/api/admin/batches/${noFile.id}/reprocess`)
      .set('Cookie', cookieHeader(superCookies))
      .expect(409);
    expect(missing.body.code).toBe(ErrorCodes.BATCH_NOT_REPROCESSABLE);
  });

  it('CA-70.57/58 audit-logs com sanitização', async () => {
    await admin.auditLog.create({
      data: {
        actorType: 'PLATFORM_USER',
        actorId: superUserId,
        tenantId,
        action: 'TEST_SECRET_PAYLOAD',
        payloadJson: {
          reason: 'ok',
          apiKey: 'fp_live_xxx',
          nested: { password: 'nope' },
        },
      },
    });

    const res = await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .query({ tenantId, action: 'TEST_SECRET_PAYLOAD' })
      .set('Cookie', cookieHeader(superCookies))
      .expect(200);

    const row = (res.body.data as Array<{ payloadJson: Record<string, unknown> }>)[0];
    expect(row?.payloadJson.apiKey).toBe('[REDACTED]');
    expect(
      (row?.payloadJson.nested as { password: string } | undefined)?.password,
    ).toBe('[REDACTED]');
    expect(row?.payloadJson.reason).toBe('ok');
  });

  it('webhook: SUBSCRIPTION_DELETED atrasado não cancela tenant reativado (caminho principal)', async () => {
    const asaasSubId = `sub_stale_main_${suffix}`;
    asaas.putSubscription({
      asaasSubId,
      customerId: `cus_stale_main_${suffix}`,
      status: 'INACTIVE',
    });

    const sub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'CANCELED',
        asaasSubId,
        asaasCustomerId: `cus_stale_main_${suffix}`,
        currentPeriodEnd: new Date(Date.now() - 60_000),
        lastEventAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: {
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      },
    });

    const eventId = `evt_stale_deleted_main_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'SUBSCRIPTION_DELETED',
        dateCreated: '2026-10-01 10:00:00',
        subscription: { id: asaasSubId, status: 'INACTIVE' },
      });
    expect(res.status).toBe(200);

    const row = await waitWebhookEvent(eventId);
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('SUPERSEDED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('TRIAL');

    await admin.billingWebhookEvent.deleteMany({ where: { asaasEventId: eventId } });
    await admin.subscription.delete({ where: { id: sub.id } });
  });

  it('webhook: SUBSCRIPTION_DELETED atrasado no fallback não cancela tenant reativado', async () => {
    const asaasSubId = `sub_stale_fallback_${suffix}`;
    // Sem registro no mock → getSubscription retorna null → fallback.
    const sub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'CANCELED',
        asaasSubId,
        asaasCustomerId: `cus_stale_fallback_${suffix}`,
        currentPeriodEnd: new Date(Date.now() - 60_000),
        // Sem lastEventAt posterior ao evento — evita OUT_OF_ORDER e força fallback.
        lastEventAt: null,
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: {
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      },
    });

    const eventId = `evt_stale_deleted_fallback_${suffix}`;
    const event = await admin.billingWebhookEvent.create({
      data: {
        asaasEventId: eventId,
        eventType: 'SUBSCRIPTION_DELETED',
        asaasSubId,
        payloadJson: {
          id: eventId,
          event: 'SUBSCRIPTION_DELETED',
          subscription: { id: asaasSubId },
        },
        eventCreatedAt: new Date('2026-12-01T10:00:00.000Z'),
        status: 'RECEIVED',
        attempts: 5,
        subscriptionId: sub.id,
        tenantId,
      },
    });

    await webhookService.processEvent(eventId);

    const row = await admin.billingWebhookEvent.findUnique({
      where: { id: event.id },
    });
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('SUPERSEDED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('TRIAL');

    await admin.billingWebhookEvent.delete({ where: { id: event.id } });
    await admin.subscription.delete({ where: { id: sub.id } });
  });

  it('webhook: PAYMENT_OVERDUE atrasado de sub antiga não rebaixa tenant reativado (caminho principal)', async () => {
    const oldAsaasSubId = `sub_stale_overdue_main_${suffix}`;
    const newAsaasSubId = `sub_current_overdue_main_${suffix}`;
    asaas.putSubscription({
      asaasSubId: oldAsaasSubId,
      customerId: `cus_stale_overdue_main_${suffix}`,
      status: 'ACTIVE',
    });
    asaas.putSubscription({
      asaasSubId: newAsaasSubId,
      customerId: `cus_current_overdue_main_${suffix}`,
      status: 'ACTIVE',
    });

    const oldSub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'CANCELED',
        asaasSubId: oldAsaasSubId,
        asaasCustomerId: `cus_stale_overdue_main_${suffix}`,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        lastEventAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    });
    const newSub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'ACTIVE',
        asaasSubId: newAsaasSubId,
        asaasCustomerId: `cus_current_overdue_main_${suffix}`,
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE', trialEndsAt: null },
    });

    const eventId = `evt_stale_overdue_main_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'PAYMENT_OVERDUE',
        dateCreated: '2026-10-01 10:00:00',
        payment: {
          id: `pay_stale_overdue_main_${suffix}`,
          subscription: oldAsaasSubId,
          status: 'OVERDUE',
        },
      });
    expect(res.status).toBe(200);

    const row = await waitWebhookEvent(eventId);
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('SUPERSEDED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('ACTIVE');

    const latest = await admin.subscription.findUnique({
      where: { id: newSub.id },
    });
    expect(latest?.status).toBe('ACTIVE');

    await admin.billingWebhookEvent.deleteMany({ where: { asaasEventId: eventId } });
    await admin.subscription.deleteMany({
      where: { id: { in: [oldSub.id, newSub.id] } },
    });
  });

  it('webhook: PAYMENT_OVERDUE atrasado de sub antiga no fallback não rebaixa tenant', async () => {
    const oldAsaasSubId = `sub_stale_overdue_fb_${suffix}`;
    const newAsaasSubId = `sub_current_overdue_fb_${suffix}`;

    const oldSub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'CANCELED',
        asaasSubId: oldAsaasSubId,
        asaasCustomerId: `cus_stale_overdue_fb_${suffix}`,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        lastEventAt: null,
      },
    });
    const newSub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'ACTIVE',
        asaasSubId: newAsaasSubId,
        asaasCustomerId: `cus_current_overdue_fb_${suffix}`,
        createdAt: new Date('2026-06-01T00:00:00.000Z'),
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE', trialEndsAt: null },
    });

    const eventId = `evt_stale_overdue_fb_${suffix}`;
    const event = await admin.billingWebhookEvent.create({
      data: {
        asaasEventId: eventId,
        eventType: 'PAYMENT_OVERDUE',
        asaasSubId: oldAsaasSubId,
        asaasPaymentId: `pay_stale_overdue_fb_${suffix}`,
        payloadJson: {
          id: eventId,
          event: 'PAYMENT_OVERDUE',
          payment: {
            id: `pay_stale_overdue_fb_${suffix}`,
            subscription: oldAsaasSubId,
            status: 'OVERDUE',
          },
        },
        eventCreatedAt: new Date('2026-12-01T10:00:00.000Z'),
        status: 'RECEIVED',
        attempts: 5,
        subscriptionId: oldSub.id,
        tenantId,
      },
    });

    await webhookService.processEvent(eventId);

    const row = await admin.billingWebhookEvent.findUnique({
      where: { id: event.id },
    });
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('SUPERSEDED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('ACTIVE');

    await admin.billingWebhookEvent.delete({ where: { id: event.id } });
    await admin.subscription.deleteMany({
      where: { id: { in: [oldSub.id, newSub.id] } },
    });
  });

  it('webhook: PAYMENT_OVERDUE da assinatura vigente leva tenant a PAST_DUE', async () => {
    const asaasSubId = `sub_current_overdue_ok_${suffix}`;
    asaas.putSubscription({
      asaasSubId,
      customerId: `cus_current_overdue_ok_${suffix}`,
      status: 'ACTIVE',
    });
    asaas.putPayment({
      id: `pay_current_overdue_ok_${suffix}`,
      subscription: asaasSubId,
      status: 'OVERDUE',
      value: 99,
      dueDate: '2026-12-01',
      paymentDate: null,
      invoiceUrl: null,
      bankSlipUrl: null,
      transactionReceiptUrl: null,
    });

    const sub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'ACTIVE',
        asaasSubId,
        asaasCustomerId: `cus_current_overdue_ok_${suffix}`,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE', trialEndsAt: null },
    });

    const eventId = `evt_current_overdue_ok_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'PAYMENT_OVERDUE',
        dateCreated: '2026-12-20 10:00:00',
        payment: {
          id: `pay_current_overdue_ok_${suffix}`,
          subscription: asaasSubId,
          status: 'OVERDUE',
        },
      });
    expect(res.status).toBe(200);

    const row = await waitWebhookEvent(eventId);
    expect(row?.status).toBe('PROCESSED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('PAST_DUE');

    const updatedSub = await admin.subscription.findUnique({
      where: { id: sub.id },
    });
    expect(updatedSub?.status).toBe('OVERDUE');

    await admin.billingWebhookEvent.deleteMany({ where: { asaasEventId: eventId } });
    await admin.subscription.delete({ where: { id: sub.id } });
    await admin.tenant.update({
      where: { id: tenantId },
      data: {
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
  });

  it('CA-70.47 stuck 30:01 com SET TIME ZONE America/Recife', async () => {
    const platform = app.get(PlatformPrismaService);
    const archiveKey = `${tenantId}/${clientId}/2026-12/${randomUUID()}/stuck-tz.zip`;
    const root = process.env.LOCAL_STORAGE_ROOT!;
    const bucket = process.env.S3_BUCKET_XMLS ?? 'fiscal-xmls';
    const full = path.join(root, bucket, archiveKey);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, 'PK\x03\x04stuck');

    const batch = await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'UPLOAD_ZIP',
        status: 'PROCESSING',
        competence: '2026-12',
        totalFiles: 1,
        processedFiles: 0,
        r2ArchiveKey: archiveKey,
        updatedAt: new Date(Date.now() - (BATCH_STUCK_THRESHOLD_MS + 1000)),
      },
    });

    await platform.$executeRawUnsafe(`SET TIME ZONE 'America/Recife'`);
    await admin.$executeRawUnsafe(`SET TIME ZONE 'America/Recife'`);

    try {
      const ok = await request(app.getHttpServer())
        .post(`/api/admin/batches/${batch.id}/reprocess`)
        .set('Cookie', cookieHeader(supportCookies))
        .expect(200);
      expect(ok.body.status).toBe('QUEUED');
      expect(ok.body.reprocessCount).toBeGreaterThanOrEqual(1);
    } finally {
      await platform.$executeRawUnsafe(`SET TIME ZONE 'UTC'`);
      await admin.$executeRawUnsafe(`SET TIME ZONE 'UTC'`);
      await admin.xmlBatch.delete({ where: { id: batch.id } }).catch(() => undefined);
    }
  });

  it('CA-70.11 MRR inclui SUSPENDED com assinatura ACTIVE', async () => {
    const plan = await admin.plan.create({
      data: {
        code: `admin70-${suffix}-mrr`,
        name: 'MRR Plan',
        priceCents: 12345,
        maxClients: 1,
        maxXmlsMonth: 1,
        maxAiCredits: 1,
        active: true,
      },
    });

    const other = await admin.tenant.create({
      data: {
        cnpj: `4${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `MRR Tenant ${suffix}`,
        slug: `mrr-${suffix}`,
        planId: plan.id,
        status: 'ACTIVE',
      },
    });

    await admin.subscription.create({
      data: {
        tenantId: other.id,
        planId: plan.id,
        status: 'ACTIVE',
      },
    });

    const suspendedTenant = await admin.tenant.create({
      data: {
        cnpj: `5${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `MRR Susp ${suffix}`,
        slug: `mrr-susp-${suffix}`,
        planId: plan.id,
        status: 'SUSPENDED',
        suspendedReason: 'MANUAL',
        suspendedAt: new Date(),
      },
    });
    await admin.subscription.create({
      data: {
        tenantId: suspendedTenant.id,
        planId: plan.id,
        status: 'ACTIVE',
      },
    });

    const dashBeforeCleanup = await request(app.getHttpServer())
      .get('/api/admin/dashboard')
      .set('Cookie', cookieHeader(superCookies))
      .expect(200);

    // Ambas ACTIVE (tenant ACTIVE + tenant SUSPENDED) entram no MRR
    expect(dashBeforeCleanup.body.mrrCents).toBeGreaterThanOrEqual(12345 * 2);

    await admin.subscription.deleteMany({
      where: { tenantId: { in: [other.id, suspendedTenant.id] } },
    });
    await admin.tenant.deleteMany({
      where: { id: { in: [other.id, suspendedTenant.id] } },
    });
    await admin.plan.delete({ where: { id: plan.id } });
  });
});
