import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import * as argon2 from 'argon2';
import type { Queue } from 'bullmq';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { HTTP_LOG_REDACT_PATHS } from '../src/common/logging/http-log-redact-paths';
import {
  ASAAS_BILLING_ADAPTER,
  MockAsaasBillingAdapter,
} from '../src/modules/billing/asaas-billing.adapter';
import { BillingWebhookService } from '../src/modules/billing/billing-webhook.service';
import { cookieHeader, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

describe('Sprint 5 QA backend fixes B1–B3 / O1–O4 (#69)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let webhookService: BillingWebhookService;
  let asaas: MockAsaasBillingAdapter;
  let billingQueue: Queue;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `qa-owner-${suffix}@example.com`;
  const analystEmail = `qa-analyst-${suffix}@example.com`;
  const password = 'SenhaForte10!';
  const webhookToken = `qa-secret-token-${suffix}`;

  let tenantId = '';
  let planStarterId = '';
  let ownerCookies: Record<string, string> = {};
  let analystCookies: Record<string, string> = {};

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
      throw new Error('Plano starter ausente após migrate deploy');
    }
    planStarterId = starter.id;

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const tenant = await admin.tenant.create({
      data: {
        cnpj: `9${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `QA Office ${suffix}`,
        slug: `qa-${suffix}`,
        planId: planStarterId,
        status: 'ACTIVE',
        users: {
          create: [
            {
              email: ownerEmail,
              name: 'Owner QA',
              role: 'TENANT_OWNER',
              passwordHash,
              active: true,
              emailVerifiedAt: new Date(),
            },
            {
              email: analystEmail,
              name: 'Analyst QA',
              role: 'FISCAL_ANALYST',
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
    billingQueue = app.get<Queue>(getQueueToken('billing-webhook'));
    asaas = app.get(ASAAS_BILLING_ADAPTER) as MockAsaasBillingAdapter;

    const ownerLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password });
    expect([200, 201]).toContain(ownerLogin.status);
    ownerCookies = parseCookies(ownerLogin);

    const analystLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: analystEmail, password });
    expect([200, 201]).toContain(analystLogin.status);
    analystCookies = parseCookies(analystLogin);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (tenantId) {
      await admin.billingWebhookEvent.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    await admin.$disconnect();
  });

  async function waitEvent(asaasEventId: string) {
    for (let i = 0; i < 40; i += 1) {
      const row = await admin.billingWebhookEvent.findUnique({
        where: { asaasEventId },
      });
      if (row && (row.status === 'PROCESSED' || row.status === 'IGNORED')) {
        return row;
      }
      await webhookService.processEvent(asaasEventId);
      await new Promise((r) => setTimeout(r, 50));
    }
    return admin.billingWebhookEvent.findUnique({ where: { asaasEventId } });
  }

  it('B1 — asaas-access-token não aparece no log pino (redact)', async () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });
    const logger = pino(
      {
        redact: { paths: [...HTTP_LOG_REDACT_PATHS], remove: true },
      },
      stream,
    );

    logger.info(
      {
        req: {
          headers: {
            'asaas-access-token': webhookToken,
            authorization: 'Bearer secret-jwt',
            cookie: 'fp_access=secret',
            'x-api-key': 'fp_live_secret',
          },
        },
      },
      'webhook probe',
    );

    // flush
    await new Promise<void>((resolve) => stream.end(resolve));
    const joined = chunks.join('');
    expect(joined).toContain('webhook probe');
    expect(joined).not.toContain(webhookToken);
    expect(joined).not.toContain('Bearer secret-jwt');
    expect(joined).not.toContain('fp_access=secret');
    expect(joined).not.toContain('fp_live_secret');

    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({ id: `evt_b1_${suffix}`, event: 'PAYMENT_REFUNDED' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(webhookToken);
  });

  it('O1 — checkout responde 200 (não 201)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/tenants/billing/checkout')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ planCode: 'starter', billingType: 'PIX' });
    expect(res.status).toBe(200);
    expect(res.body.invoiceUrl).toBeTruthy();
    expect(res.body.asaasSubId).toBeTruthy();
  });

  it('B2 — SUBSCRIPTION_DELETED cancela tenant; após period_end bloqueia', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    expect(sub?.asaasSubId).toBeTruthy();

    const futureEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await admin.subscription.update({
      where: { id: sub!.id },
      data: {
        status: 'ACTIVE',
        currentPeriodEnd: futureEnd,
      },
    });
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'INACTIVE');

    const eventId = `evt_deleted_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'SUBSCRIPTION_DELETED',
        dateCreated: '2026-12-20 10:00:00',
        subscription: { id: sub!.asaasSubId, status: 'INACTIVE' },
      });
    expect(res.status).toBe(200);
    await waitEvent(eventId);

    let tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    let subscription = await admin.subscription.findUnique({
      where: { id: sub!.id },
    });
    expect(subscription?.status).toBe('CANCELED');
    expect(tenant?.status).toBe('CANCELED');

    // Ainda dentro do período → leitura OK
    const clientsOk = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(clientsOk.status).toBe(200);

    // Expira o período → BLOCKED
    await admin.subscription.update({
      where: { id: sub!.id },
      data: { currentPeriodEnd: new Date(Date.now() - 60_000) },
    });

    const clientsBlocked = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(clientsBlocked.status).toBe(403);
    expect(clientsBlocked.body.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);

    const meOwner = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(meOwner.status).toBe(200);
  });

  it('B3 — PAYMENT_RECEIVED antigo com OVERDUE aberto não reativa (IGNORED/SUPERSEDED)', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    expect(sub?.asaasSubId).toBeTruthy();

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });
    await admin.subscription.update({
      where: { id: sub!.id },
      data: {
        status: 'OVERDUE',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    asaas.clearPaymentsForSubscription(sub!.asaasSubId!);
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'ACTIVE');
    asaas.putPayment({
      id: `pay_open_overdue_${suffix}`,
      status: 'OVERDUE',
      dueDate: '2026-12-01',
      paymentDate: null,
      value: 99,
      invoiceUrl: null,
      bankSlipUrl: null,
      transactionReceiptUrl: null,
      subscription: sub!.asaasSubId!,
    });
    asaas.putPayment({
      id: `pay_old_received_${suffix}`,
      status: 'RECEIVED',
      dueDate: '2026-11-01',
      paymentDate: '2026-11-02',
      value: 99,
      invoiceUrl: null,
      bankSlipUrl: null,
      transactionReceiptUrl: null,
      subscription: sub!.asaasSubId!,
    });

    const eventId = `evt_old_received_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: eventId,
        event: 'PAYMENT_RECEIVED',
        dateCreated: '2026-11-02 12:00:00',
        payment: {
          id: `pay_old_received_${suffix}`,
          subscription: sub!.asaasSubId,
          status: 'RECEIVED',
        },
      });
    expect(res.status).toBe(200);
    const row = await waitEvent(eventId);
    expect(row?.status).toBe('IGNORED');
    expect(row?.ignoredReason).toBe('SUPERSEDED');

    const tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    const subscription = await admin.subscription.findUnique({
      where: { id: sub!.id },
    });
    expect(tenant?.status).toBe('PAST_DUE');
    expect(subscription?.status).toBe('OVERDUE');
  });

  it('O2 — logout liberado para ANALYST em PAST_DUE', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });

    const res = await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader(analystCookies));
    expect([200, 201]).toContain(res.status);
  });

  it('O3 — revoke de API Key por não-OWNER em PAST_DUE → AUTH_FORBIDDEN', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });

    const res = await request(app.getHttpServer())
      .delete(`/api/api-keys/${randomUUID()}`)
      .set('Cookie', cookieHeader(analystCookies));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(ErrorCodes.AUTH_FORBIDDEN);
  });

  it('O4 — filtro asaasSubId nulo não casa eventos de outros tenants', async () => {
    const otherTenant = await admin.tenant.create({
      data: {
        cnpj: `7${suffix.replace(/\D/g, '').padEnd(13, '1')}`.slice(0, 14),
        name: `Other ${suffix}`,
        slug: `other-${suffix}`,
        planId: planStarterId,
        status: 'ACTIVE',
      },
    });
    const orphanSub = await admin.subscription.create({
      data: {
        tenantId: otherTenant.id,
        planId: planStarterId,
        status: 'ACTIVE',
        asaasSubId: null,
        asaasCustomerId: `cus_orphan_${suffix}`,
      },
    });

    const foreignEventId = `evt_foreign_${suffix}`;
    await admin.billingWebhookEvent.create({
      data: {
        id: randomUUID(),
        asaasEventId: foreignEventId,
        eventType: 'PAYMENT_CONFIRMED',
        asaasSubId: null,
        status: 'RECEIVED',
        payloadJson: { id: foreignEventId, event: 'PAYMENT_CONFIRMED' },
      },
    });

    // Processa evento do tenant principal; não deve marcar o evento órfão
    const ownSub = await admin.subscription.findFirst({
      where: { tenantId, asaasSubId: { not: null } },
    });
    expect(ownSub?.asaasSubId).toBeTruthy();
    asaas.clearPaymentsForSubscription(ownSub!.asaasSubId!);
    asaas.setSubscriptionStatus(ownSub!.asaasSubId!, 'ACTIVE');

    const ownEventId = `evt_own_${suffix}`;
    await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: ownEventId,
        event: 'PAYMENT_CONFIRMED',
        payment: {
          id: `pay_own_${suffix}`,
          subscription: ownSub!.asaasSubId,
          status: 'CONFIRMED',
        },
      });
    await waitEvent(ownEventId);

    const foreign = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: foreignEventId },
    });
    expect(foreign?.status).toBe('RECEIVED');
    expect(foreign?.tenantId).toBeNull();

    await admin.billingWebhookEvent.deleteMany({
      where: { asaasEventId: { in: [foreignEventId, ownEventId] } },
    });
    await admin.subscription.delete({ where: { id: orphanSub.id } });
    await admin.tenant.delete({ where: { id: otherTenant.id } });
  });

  it('review-B1 — falha transitória Asaas: FAILED → reprocesso OK; 5ª tenta fallback', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId, asaasSubId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(sub?.asaasSubId).toBeTruthy();

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });
    await admin.subscription.update({
      where: { id: sub!.id },
      data: {
        status: 'OVERDUE',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        lastEventAt: null,
      },
    });
    asaas.clearPaymentsForSubscription(sub!.asaasSubId!);
    asaas.setSubscriptionStatus(sub!.asaasSubId!, 'ACTIVE');

    // Insere direto (sem fila) para controlar tentativas sem corrida com o worker.
    const transientId = `evt_transient_${suffix}`;
    await admin.billingWebhookEvent.create({
      data: {
        id: randomUUID(),
        asaasEventId: transientId,
        eventType: 'PAYMENT_CONFIRMED',
        asaasSubId: sub!.asaasSubId,
        asaasPaymentId: `pay_transient_${suffix}`,
        status: 'RECEIVED',
        attempts: 0,
        eventCreatedAt: new Date('2026-12-28T18:00:00.000Z'),
        payloadJson: {
          id: transientId,
          event: 'PAYMENT_CONFIRMED',
          payment: {
            id: `pay_transient_${suffix}`,
            subscription: sub!.asaasSubId,
            status: 'CONFIRMED',
          },
        },
      },
    });

    // 1) Asaas indisponível → FAILED (attempts=1)
    asaas.setUnavailable(true);
    await webhookService.processEvent(transientId);

    let row = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: transientId },
    });
    expect(row?.status).toBe('FAILED');
    expect(row?.attempts).toBe(1);
    expect(row?.lastError).toBe('ASAAS_UNAVAILABLE');

    let tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('PAST_DUE');

    // 2) Asaas volta → reprocessa FAILED e promove ACTIVE
    asaas.setUnavailable(false);
    await webhookService.processEvent(transientId);
    row = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: transientId },
    });
    expect(row?.status).toBe('PROCESSED');
    expect(row?.attempts).toBe(2);
    tenant = await admin.tenant.findUnique({ where: { id: tenantId } });
    expect(tenant?.status).toBe('ACTIVE');

    // 3) Desistência na 5ª tentativa com Asaas continuamente indisponível
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });
    await admin.subscription.update({
      where: { id: sub!.id },
      data: { status: 'OVERDUE', lastEventAt: null },
    });
    asaas.setUnavailable(true);

    const giveUpId = `evt_giveup_${suffix}`;
    await admin.billingWebhookEvent.create({
      data: {
        id: randomUUID(),
        asaasEventId: giveUpId,
        eventType: 'PAYMENT_OVERDUE',
        asaasSubId: sub!.asaasSubId,
        asaasPaymentId: `pay_giveup_${suffix}`,
        status: 'RECEIVED',
        attempts: 0,
        eventCreatedAt: new Date('2026-12-29T13:00:00.000Z'),
        payloadJson: {
          id: giveUpId,
          event: 'PAYMENT_OVERDUE',
          payment: {
            id: `pay_giveup_${suffix}`,
            subscription: sub!.asaasSubId,
            status: 'OVERDUE',
          },
        },
      },
    });

    for (let i = 0; i < 5; i += 1) {
      await webhookService.processEvent(giveUpId);
    }

    const giveUp = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: giveUpId },
    });
    expect(giveUp?.attempts).toBe(5);
    expect(giveUp?.status).toBe('PROCESSED');
    expect(giveUp?.ignoredReason).toBe('FALLBACK_EVENT_DATE');

    // Já PROCESSED: novas chamadas são no-op (sem loop)
    asaas.setUnavailable(false);
    await webhookService.processEvent(giveUpId);
    const after = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: giveUpId },
    });
    expect(after?.attempts).toBe(5);
    expect(after?.status).toBe('PROCESSED');
  });

  it('R3-O1 — reenvio HTTP de evento FAILED reenfileira na hora', async () => {
    const sub = await admin.subscription.findFirst({
      where: { tenantId, asaasSubId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    expect(sub?.asaasSubId).toBeTruthy();

    const failedId = `evt_failed_retry_${suffix}`;
    await admin.billingWebhookEvent.create({
      data: {
        id: randomUUID(),
        asaasEventId: failedId,
        eventType: 'PAYMENT_CONFIRMED',
        asaasSubId: sub!.asaasSubId,
        status: 'FAILED',
        attempts: 1,
        lastError: 'ASAAS_UNAVAILABLE',
        payloadJson: {
          id: failedId,
          event: 'PAYMENT_CONFIRMED',
          payment: { subscription: sub!.asaasSubId, status: 'CONFIRMED' },
        },
      },
    });

    const beforeJobs = await billingQueue.getJobs([
      'waiting',
      'delayed',
      'active',
    ]);
    const beforeCount = beforeJobs.filter(
      (j) => j.data.asaasEventId === failedId,
    ).length;

    const res = await request(app.getHttpServer())
      .post('/api/billing/asaas/webhook')
      .set('asaas-access-token', webhookToken)
      .send({
        id: failedId,
        event: 'PAYMENT_CONFIRMED',
        payment: { subscription: sub!.asaasSubId, status: 'CONFIRMED' },
      });
    expect(res.status).toBe(200);

    const afterJobs = await billingQueue.getJobs([
      'waiting',
      'delayed',
      'active',
    ]);
    const afterCount = afterJobs.filter(
      (j) => j.data.asaasEventId === failedId,
    ).length;
    expect(afterCount).toBeGreaterThan(beforeCount);

    const row = await admin.billingWebhookEvent.findUnique({
      where: { asaasEventId: failedId },
    });
    expect(row?.status).toBe('FAILED');
  });
});
