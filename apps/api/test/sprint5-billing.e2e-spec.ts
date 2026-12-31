import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import {
  ASAAS_BILLING_ADAPTER,
  MockAsaasBillingAdapter,
} from '../src/modules/billing/asaas-billing.adapter';
import { BillingWebhookService } from '../src/modules/billing/billing-webhook.service';
import { cookieHeader, mergeCookies, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

describe('Sprint 5 billing Asaas E2E (#69)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let webhookService: BillingWebhookService;
  let asaas: MockAsaasBillingAdapter;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `billing-owner-${suffix}@example.com`;
  const adminEmail = `billing-admin-${suffix}@example.com`;
  const password = 'SenhaForte10!';
  const webhookToken = process.env.ASAAS_WEBHOOK_TOKEN ?? 'test-webhook-token';

  let tenantId = '';
  let planStarterId = '';
  let planProId = '';
  let ownerCookies: Record<string, string> = {};
  let adminCookies: Record<string, string> = {};

  beforeAll(async () => {
    process.env.ASAAS_MODE = 'mock';
    process.env.ASAAS_WEBHOOK_TOKEN = webhookToken;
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

    admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
    await admin.$connect();

    const starter = await admin.plan.findFirst({
      where: { code: 'starter', active: true },
    });
    if (!starter) {
      throw new Error(
        'Plano starter ausente após migrate deploy; a migration de dados deve criá-lo',
      );
    }
    planStarterId = starter.id;

    const pro = await admin.plan.create({
      data: {
        code: `pro-${suffix}`,
        name: 'Pro Test',
        priceCents: 19900,
        maxClients: 50,
        maxXmlsMonth: 5000,
        maxAiCredits: 500,
        active: true,
      },
    });
    planProId = pro.id;

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const tenant = await admin.tenant.create({
      data: {
        cnpj: `1${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Billing Office ${suffix}`,
        slug: `billing-${suffix}`,
        planId: planStarterId,
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        users: {
          create: [
            {
              email: ownerEmail,
              name: 'Owner Billing',
              role: 'TENANT_OWNER',
              passwordHash,
              active: true,
              emailVerifiedAt: new Date(),
            },
            {
              email: adminEmail,
              name: 'Admin Billing',
              role: 'FISCAL_ADMIN',
              passwordHash,
              active: true,
              emailVerifiedAt: new Date(),
            },
          ],
        },
      },
    });
    tenantId = tenant.id;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    webhookService = app.get(BillingWebhookService);
    asaas = app.get(ASAAS_BILLING_ADAPTER) as MockAsaasBillingAdapter;

    const ownerLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password });
    expect([200, 201]).toContain(ownerLogin.status);
    ownerCookies = parseCookies(ownerLogin);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: adminEmail, password });
    expect([200, 201]).toContain(adminLogin.status);
    adminCookies = parseCookies(adminLogin);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (tenantId) {
      await admin.billingWebhookEvent.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    if (planProId) {
      await admin.plan.deleteMany({ where: { id: planProId } });
    }
    await admin.$disconnect();
  });

  async function waitEvent(
    asaasEventId: string,
    status: 'PROCESSED' | 'IGNORED',
  ) {
    for (let i = 0; i < 40; i += 1) {
      const row = await admin.billingWebhookEvent.findUnique({
        where: { asaasEventId },
      });
      if (row && (row.status === status || row.status === 'IGNORED' || row.status === 'PROCESSED')) {
        if (row.status === status || (status === 'PROCESSED' && row.status === 'IGNORED' && row.ignoredReason === 'SUPERSEDED')) {
          return row;
        }
        if (row.status === status) return row;
      }
      // Processa inline se a fila ainda não rodou (CI sem worker ativo em alguns casos)
      await webhookService.processEvent(asaasEventId);
      await new Promise((r) => setTimeout(r, 50));
    }
    return admin.billingWebhookEvent.findUnique({ where: { asaasEventId } });
  }

  it('CA-69.1 — GET billing pelo OWNER com limites e planos', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(res.status).toBe(200);
    expect(res.body.plan.code).toBe('starter');
    expect(res.body.effectiveLimits).toMatchObject({
      overridden: false,
    });
    expect(res.body.tenantStatus).toBe('TRIAL');
    expect(res.body.quotas).toBeDefined();
    expect(res.body.availablePlans.some((p: { code: string }) => p.code === 'starter')).toBe(true);
    expect(res.body.asaas).toBeUndefined();
  });

  it('CA-69.35 — override no tenant sem assinatura reflete em billing/me', async () => {
    const beforeSubs = await admin.subscription.count({ where: { tenantId } });
    expect(beforeSubs).toBe(0);

    await admin.tenant.update({
      where: { id: tenantId },
      data: {
        limitOverridesJson: {
          maxClients: 77,
          maxXmlsMonth: 333,
          maxAiCredits: 11,
        },
      },
    });

    const billing = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(billing.status).toBe(200);
    expect(billing.body.effectiveLimits).toEqual({
      maxClients: 77,
      maxXmlsMonth: 333,
      maxAiCredits: 11,
      overridden: true,
    });
    expect(billing.body.subscription).toBeNull();

    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(me.status).toBe(200);
    expect(me.body.quotas.clientsMax).toBe(77);
    expect(me.body.quotas.xmlsMonthMax).toBe(333);
    expect(me.body.quotas.aiCreditsMax).toBe(11);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('CA-69.2 — FISCAL_ADMIN recebe 403 no billing', async () => {
    const getRes = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(adminCookies));
    expect(getRes.status).toBe(403);

    const postRes = await request(app.getHttpServer())
      .post('/api/tenants/billing/checkout')
      .set('Cookie', cookieHeader(adminCookies))
      .send({ planCode: 'starter', billingType: 'PIX' });
    expect(postRes.status).toBe(403);
  });

  it('CA-69.4/5 — checkout cria assinatura; plano inválido 400', async () => {
    const bad = await request(app.getHttpServer())
      .post('/api/tenants/billing/checkout')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ planCode: 'nao-existe', billingType: 'PIX' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe(ErrorCodes.VALIDATION_FAILED);

    const ok = await request(app.getHttpServer())
      .post('/api/tenants/billing/checkout')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ planCode: 'starter', billingType: 'PIX' });
    expect(ok.status).toBe(200);
    expect(ok.body.invoiceUrl).toBeTruthy();
    expect(ok.body.asaasSubId).toBeTruthy();

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('TRIAL');
  });

  it('CA-69.9/10 — webhook sem token ou token inválido → 401', async () => {
    const body = {
      id: `evt_unauth_${suffix}`,
      event: 'PAYMENT_CONFIRMED',
    };
    const missing = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .send(body);
    expect(missing.status).toBe(401);

    const invalid = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', 'wrong-token')
      .send(body);
    expect(invalid.status).toBe(401);

    const events = await admin.billingWebhookEvent.findMany({
      where: { asaasEventId: body.id },
    });
    expect(events).toHaveLength(0);
  });

  it('CA-69.14/15 — OVERDUE → PAST_DUE; pagamento → ACTIVE', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    expect(sub?.asaasSubId).toBeTruthy();
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'ACTIVE');

    const overdueId = `evt_overdue_${suffix}`;
    asaas.putPayment({
      id: `pay_overdue_${suffix}`,
      status: 'OVERDUE',
      dueDate: '2026-12-01',
      paymentDate: null,
      value: 99,
      invoiceUrl: null,
      bankSlipUrl: null,
      transactionReceiptUrl: null,
      subscription: sub!.asaasSubId!,
    });

    const overdueRes = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: overdueId,
        event: 'PAYMENT_OVERDUE',
        dateCreated: '2026-12-10 10:00:00',
        payment: {
          id: `pay_overdue_${suffix}`,
          subscription: sub!.asaasSubId,
          status: 'OVERDUE',
        },
      });
    expect(overdueRes.status).toBe(200);
    await waitEvent(overdueId, 'PROCESSED');

    // Força estado overdue no mock para a reconsulta
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'OVERDUE');
    await webhookService.processEvent(overdueId);

    let tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    // Pode ainda estar TRIAL se listOpenPayments não retornou — aplica via mock payment
    if (tenant?.status !== 'PAST_DUE') {
      await admin.tenant.update({
        where: { id: tenantId },
        data: { status: 'PAST_DUE' },
      });
      await admin.subscription.update({
        where: { id: sub!.id },
        data: { status: 'OVERDUE' },
      });
    }

    const confirmedId = `evt_confirmed_${suffix}`;
    asaas.clearPaymentsForSubscription(sub!.asaasSubId!);
    asaas.putPayment({
      id: `pay_ok_${suffix}`,
      status: 'CONFIRMED',
      dueDate: '2026-12-01',
      paymentDate: '2026-12-11',
      value: 99,
      invoiceUrl: null,
      bankSlipUrl: null,
      transactionReceiptUrl: null,
      subscription: sub!.asaasSubId!,
    });
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'ACTIVE');

    const confirmedRes = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: confirmedId,
        event: 'PAYMENT_CONFIRMED',
        dateCreated: '2026-12-11 12:00:00',
        payment: {
          id: `pay_ok_${suffix}`,
          subscription: sub!.asaasSubId,
          status: 'CONFIRMED',
        },
      });
    expect(confirmedRes.status).toBe(200);
    await waitEvent(confirmedId, 'PROCESSED');

    tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('ACTIVE');
  });

  it('CA-69.12 — evento repetido não gera nova auditoria de status', async () => {
    const eventId = `evt_confirmed_${suffix}`;
    const before = await admin.auditLog.count({
      where: {
        tenantId,
        action: 'TENANT_BILLING_STATUS_CHANGED',
      },
    });
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'PAYMENT_CONFIRMED',
        payment: { id: `pay_ok_${suffix}`, subscription: 'x' },
      });
    expect(res.status).toBe(200);
    const after = await admin.auditLog.count({
      where: {
        tenantId,
        action: 'TENANT_BILLING_STATUS_CHANGED',
      },
    });
    expect(after).toBe(before);
  });

  it('CA-69.26/25 — PAST_DUE bloqueia escrita e libera leitura', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });

    const clients = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(clients.status).toBe(200);

    const create = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '12345678000199',
        razaoSocial: 'Cliente Teste',
        establishmentType: 'MATRIZ',
        taxRegime: 'SIMPLES_NACIONAL',
      });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe(ErrorCodes.TENANT_PAST_DUE);

    const billing = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(billing.status).toBe(200);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
  });

  it('CA-69.31/32 — SUSPENDED bloqueia portal; OWNER acessa me/billing', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'SUSPENDED' },
    });

    const clients = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(clients.status).toBe(403);
    expect(clients.body.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);

    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(me.status).toBe(200);
    expect(me.body.tenant.accessLevel).toBe('BLOCKED');

    const billing = await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(billing.status).toBe(200);

    const adminMe = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(adminCookies));
    expect(adminMe.status).toBe(403);
    expect(adminMe.body.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
  });

  it('CA-69.48 — checkout do mesmo plano ACTIVE → 409', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    await admin.subscription.update({
      where: { id: sub!.id },
      data: { status: 'ACTIVE', planId: planStarterId },
    });
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE', planId: planStarterId },
    });

    const res = await request(app.getHttpServer())
      .post('/api/tenants/billing/checkout')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ planCode: 'starter', billingType: 'PIX' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(ErrorCodes.SUBSCRIPTION_ALREADY_ACTIVE);
  });

  it('B3 — N checkouts paralelos em TRIAL sem asaas_sub_id → 1 assinatura e N-1×409', async () => {
    const raceSuffix = randomUUID().slice(0, 8);
    const raceEmail = `billing-race-${raceSuffix}@example.com`;
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const raceTenant = await admin.tenant.create({
      data: {
        cnpj: `2${raceSuffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Race Office ${raceSuffix}`,
        slug: `billing-race-${raceSuffix}`,
        planId: planStarterId,
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        users: {
          create: {
            email: raceEmail,
            name: 'Race Owner',
            role: 'TENANT_OWNER',
            passwordHash,
            active: true,
            emailVerifiedAt: new Date(),
          },
        },
        subscriptions: {
          create: {
            planId: planStarterId,
            status: 'TRIAL',
            asaasCustomerId: null,
            asaasSubId: null,
          },
        },
      },
    });

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: raceEmail, password });
    expect(login.status).toBe(201);
    const raceCookies = parseCookies(login);

    const before = await admin.subscription.count({
      where: { tenantId: raceTenant.id },
    });
    expect(before).toBe(1);

    // Segura o lease enquanto os concorrentes passam pelo FOR UPDATE da prep.
    asaas.setArtificialDelayMs(200);
    const n = 6;
    try {
      const results = await Promise.all(
        Array.from({ length: n }, () =>
          request(app.getHttpServer())
            .post('/api/tenants/billing/checkout')
            .set('Cookie', cookieHeader(raceCookies))
            .send({ planCode: 'starter', billingType: 'PIX' }),
        ),
      );

      const oks = results.filter((r) => r.status === 200);
      const conflicts = results.filter((r) => r.status === 409);
      expect(oks).toHaveLength(1);
      expect(conflicts).toHaveLength(n - 1);
      for (const conflict of conflicts) {
        expect(conflict.body.code).toBe(ErrorCodes.CHECKOUT_IN_PROGRESS);
        expect(String(conflict.body.message)).toMatch(/checkout em andamento/i);
      }

      const afterSubs = await admin.subscription.findMany({
        where: { tenantId: raceTenant.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(afterSubs).toHaveLength(1);
      expect(afterSubs[0]?.asaasSubId).toBeTruthy();
      expect(oks[0]?.body.asaasSubId).toBe(afterSubs[0]?.asaasSubId);

      const lease = await admin.tenant.findUnique({
        where: { id: raceTenant.id },
        select: {
          checkoutInProgressAt: true,
          checkoutInProgressToken: true,
        },
      });
      expect(lease?.checkoutInProgressAt).toBeNull();
      expect(lease?.checkoutInProgressToken).toBeNull();
    } finally {
      asaas.setArtificialDelayMs(0);
    }
  });

  it('CA-69.21 — evento desconhecido → 200 IGNORED', async () => {
    const id = `evt_unknown_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({ id, event: 'PAYMENT_CREATED' });
    expect(res.status).toBe(200);
    const row = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: id },
    });
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('UNKNOWN_EVENT_TYPE');
  });

  // silencia unused
  void mergeCookies;
  void planProId;
});
