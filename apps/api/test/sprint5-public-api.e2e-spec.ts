import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Prisma, PrismaClient } from '@saas-fiscal/database';
import { CRC_DISCLAIMER, ErrorCodes } from '@saas-fiscal/shared';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { configureHttpBodyParsers } from '../src/common/http/configure-http-app';
import { setupPublicApiOpenApi } from '../src/modules/public-api/openapi';
import { cookieHeader, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

function buildXml(accessKey44: string, crt = 1): string {
  return `
<nfeSimulado>
  <accessKey44>${accessKey44}</accessKey44>
  <crt>${crt}</crt>
  <issuerCnpj>11222333000181</issuerCnpj>
  <totalAmountBrl>1000.00</totalAmountBrl>
  <declaredCbsBrl>9.00</declaredCbsBrl>
  <declaredIbsBrl>1.00</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>Produto API Publica</xProd>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>1000.00</unitValueBrl>
    <totalValueBrl>1000.00</totalValueBrl>
    <cst>000</cst>
    <cClassTrib>000001</cClassTrib>
    <declaredCbsBrl>9.00</declaredCbsBrl>
    <declaredIbsBrl>1.00</declaredIbsBrl>
    <hasIbscbsGroup>true</hasIbscbsGroup>
  </item>
</nfeSimulado>`;
}

describe('Sprint 5 — API Pública v1 e API Keys E2E (#67)', () => {
  let app: NestExpressApplication;
  let admin: PrismaClient;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `pub-owner-${suffix}@example.com`;
  const adminEmail = `pub-admin-${suffix}@example.com`;
  const password = 'SenhaForte10!';

  let tenantId = '';
  let tenantBId = '';
  let planStarterId = '';
  let planOtherId = '';
  let clientCnpj = '';
  let clientBCnpj = '';
  let ownerCookies: Record<string, string> = {};
  let adminCookies: Record<string, string> = {};
  let apiKeyRaw = '';
  let apiKeyId = '';
  let readOnlyKey = '';

  beforeAll(async () => {
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';
    process.env.STORAGE_MODE = 'local';
    process.env.LOCAL_STORAGE_ROOT =
      process.env.LOCAL_STORAGE_ROOT ?? `/tmp/saas-fiscal-pub-${suffix}`;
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
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

    admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
    await admin.$connect();

    const starter =
      (await admin.plan.findFirst({ where: { code: 'starter' } })) ??
      (await admin.plan.create({
        data: {
          code: 'starter',
          name: 'Starter',
          priceCents: 9900,
          maxClients: 10,
          maxXmlsMonth: 1000,
          maxAiCredits: 100,
        },
      }));
    planStarterId = starter.id;

    const other = await admin.plan.create({
      data: {
        code: `other-${suffix}`,
        name: 'Other Plan',
        priceCents: 1,
        maxClients: 5,
        maxXmlsMonth: 100,
        maxAiCredits: 50,
        active: true,
        featuresJson: { publicApi: false },
      },
    });
    planOtherId = other.id;

    const existingRule = await admin.fiscalRuleVersion.findFirst({
      where: { isActive: true },
    });
    if (!existingRule) {
      await admin.fiscalRuleVersion.create({
        data: {
          id: randomUUID(),
          rtcRegularVersion: 'mock-1.0.0',
          rtcSimplesVersion: 'mock-1.0.0',
          cclasstribDate: new Date('2026-01-01'),
          siscomexNcmDate: new Date('2026-01-01'),
          checksumSha256: `checksum-pub-${suffix}`,
          isActive: true,
          deployedAt: new Date(),
        },
      });
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    clientCnpj = `2${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14);
    clientBCnpj = `3${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14);

    const tenant = await admin.tenant.create({
      data: {
        cnpj: `1${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Public API Office ${suffix}`,
        slug: `pub-${suffix}`,
        planId: planStarterId,
        status: 'ACTIVE',
        users: {
          create: [
            {
              email: ownerEmail,
              name: 'Owner',
              role: 'TENANT_OWNER',
              passwordHash,
              active: true,
              emailVerifiedAt: new Date(),
            },
            {
              email: adminEmail,
              name: 'Admin',
              role: 'FISCAL_ADMIN',
              passwordHash,
              active: true,
              emailVerifiedAt: new Date(),
            },
          ],
        },
        clients: {
          create: {
            cnpj: clientCnpj,
            razaoSocial: 'Cliente A',
            taxRegime: 'SIMPLES_NACIONAL',
            active: true,
          },
        },
      },
      include: { users: true, clients: true },
    });
    tenantId = tenant.id;

    const tenantB = await admin.tenant.create({
      data: {
        cnpj: `9${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Other Tenant ${suffix}`,
        slug: `pub-b-${suffix}`,
        planId: planOtherId,
        status: 'ACTIVE',
        users: {
          create: {
            email: `owner-b-${suffix}@example.com`,
            name: 'Owner B',
            role: 'TENANT_OWNER',
            passwordHash,
            active: true,
            emailVerifiedAt: new Date(),
          },
        },
        clients: {
          create: {
            cnpj: clientBCnpj,
            razaoSocial: 'Cliente B',
            taxRegime: 'LUCRO_PRESUMIDO',
            active: true,
          },
        },
      },
    });
    tenantBId = tenantB.id;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureHttpBodyParsers(app);
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    setupPublicApiOpenApi(app);
    await app.init();

    const loginOwner = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password });
    expect([200, 201]).toContain(loginOwner.status);
    ownerCookies = parseCookies(loginOwner);

    const loginAdmin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: adminEmail, password });
    expect([200, 201]).toContain(loginAdmin.status);
    adminCookies = parseCookies(loginAdmin);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await admin?.$disconnect();
  });

  it('CA-67.5 — FISCAL_ADMIN não gerencia API Keys', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/api-keys')
      .set('Cookie', cookieHeader(adminCookies));
    expect(res.status).toBe(403);
  });

  it('CA-67.3 / CA-67.4 — cria e lista chave sem segredo', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        name: 'Integração ERP',
        scopes: ['audits:write', 'audits:read', 'classify:write'],
        rateLimitRpm: 999,
      });
    // rateLimitRpm no body → strict schema → 400
    expect(created.status).toBe(400);
    expect(created.body.code).toBe(ErrorCodes.VALIDATION_FAILED);

    const ok = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        name: 'Integração ERP',
        scopes: ['audits:write', 'audits:read', 'classify:write'],
      });
    expect(ok.status).toBe(201);
    expect(ok.body.apiKey).toMatch(/^fp_live_/);
    expect(ok.body.rateLimitRpm).toBe(120);
    expect(ok.body.keyHash).toBeUndefined();
    apiKeyRaw = ok.body.apiKey as string;
    apiKeyId = ok.body.id as string;

    const list = await request(app.getHttpServer())
      .get('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(list.status).toBe(200);
    expect(list.body.data[0].apiKey).toBeUndefined();
    expect(list.body.data[0].keyHash).toBeUndefined();
    expect(list.body.data[0].keyPrefix).toMatch(/^fp_live_/);

    const readOnly = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ name: 'Read only', scopes: ['audits:read'] });
    expect(readOnly.status).toBe(201);
    readOnlyKey = readOnly.body.apiKey as string;
  });

  it('CA-67.1 / CA-67.2 — auth e escopos', async () => {
    const missing = await request(app.getHttpServer()).get(
      `/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`,
    );
    expect(missing.status).toBe(401);

    const bad = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', 'fp_live_ffffffff_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    expect(bad.status).toBe(401);

    const scope = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', readOnlyKey)
      .set('Idempotency-Key', 'scope-1')
      .send({ xmlUtf8: buildXml('35260111222333000181550010000000011000000001') });
    expect(scope.status).toBe(403);
  });

  it('CA-67.12 — Idempotency-Key obrigatório', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .send({ xmlUtf8: buildXml('35260111222333000181550010000000011000000002') });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ErrorCodes.IDEMPOTENCY_KEY_REQUIRED);
  });

  it('CA-67.24 / CA-67.38 / CA-67.44 / CA-67.45 — auditoria síncrona', async () => {
    const accessKey = '35260111222333000181550010000000011000000003';
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'audit-xml-1')
      .send({
        xmlUtf8: buildXml(accessKey, 1),
        clientCnpj,
      });
    expect(res.status).toBe(200);
    expect(res.body.persisted).toBe(false);
    expect(res.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
    expect(res.body.meta.fiscalRuleVersionId).toBeTruthy();
    expect(res.body.meta.rtcRegularVersion).toBeTruthy();
    expect(res.headers['x-ratelimit-limit']).toBeTruthy();

    const batches = await admin.xmlBatch.count({
      where: { tenantId, source: 'PUBLIC_API' },
    });
    // ainda sem lote criado nesta chamada
    expect(batches).toBe(0);

    const noRegime = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'audit-xml-no-regime')
      .send({ xmlUtf8: buildXml('35260111222333000181550010000000011000000004', 3) });
    expect(noRegime.status).toBe(400);
    expect(noRegime.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
  });

  it('CA-67.14 / CA-67.16 — idempotência replay e conflito', async () => {
    const accessKey = '35260111222333000181550010000000011000000005';
    const body = { xmlUtf8: buildXml(accessKey, 1), clientCnpj };
    const first = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'replay-1')
      .send(body);
    expect(first.status).toBe(200);

    const replay = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'replay-1')
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.accessKey44).toBe(first.body.accessKey44);

    const conflict = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'replay-1')
      .send({
        xmlUtf8: buildXml('35260111222333000181550010000000011000000006', 1),
        clientCnpj,
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe(ErrorCodes.IDEMPOTENCY_KEY_REUSED);
  });

  it('CA-67.25 / CA-67.27 / CA-67.28 — lote público e isolamento', async () => {
    const xml = buildXml('35260111222333000181550010000000011000000007', 1);
    const created = await request(app.getHttpServer())
      .post('/api/v1/audits/batches')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'batch-1')
      .field('clientCnpj', clientCnpj)
      .field('competence', '2026-01')
      .attach('file', Buffer.from(xml, 'utf8'), 'nota.xml');
    expect(created.status).toBe(202);
    expect(created.body.batchId).toBeTruthy();
    expect(created.body.status).toBe('QUEUED');
    expect(created.body.meta?.disclaimer).toBe(CRC_DISCLAIMER);
    expect(created.body.meta?.fiscalRuleVersionId).toBeTruthy();
    expect(created.body.meta?.rtcRegularVersion).toBeTruthy();

    const row = await admin.xmlBatch.findUnique({
      where: { id: created.body.batchId },
    });
    expect(row?.source).toBe('PUBLIC_API');
    expect(row?.tenantId).toBe(tenantId);

    const audit = await admin.auditLog.findFirst({
      where: {
        tenantId,
        action: 'PUBLIC_API_BATCH_CREATED',
        actorType: 'API_KEY',
        actorId: apiKeyId,
      },
    });
    expect(audit).toBeTruthy();

    const status = await request(app.getHttpServer())
      .get(`/api/v1/audits/batches/${created.body.batchId}`)
      .set('X-API-Key', apiKeyRaw);
    expect(status.status).toBe(200);
    expect(status.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
    expect(status.body.source).toBe('PUBLIC_API');

    const foreign = await request(app.getHttpServer())
      .post('/api/v1/audits/batches')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'batch-foreign')
      .field('clientCnpj', clientBCnpj)
      .field('competence', '2026-01')
      .attach('file', Buffer.from(xml, 'utf8'), 'nota.xml');
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe(ErrorCodes.CLIENT_NOT_FOUND);
  });

  it('CA-67.41 / CA-67.43 — risk-summary zerado e competence inválida', async () => {
    const empty = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-06`)
      .set('X-API-Key', apiKeyRaw);
    expect(empty.status).toBe(200);
    expect(empty.body.totalRiskBrl).toBe('0.00');
    expect(empty.body.semaphore).toBe('GREEN');
    expect(empty.body.topFindings).toEqual([]);
    expect(empty.body.meta.disclaimer).toBe(CRC_DISCLAIMER);

    const bad = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary`)
      .set('X-API-Key', apiKeyRaw);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe(ErrorCodes.VALIDATION_FAILED);

    const other = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientBCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(other.status).toBe(404);
  });

  it('CA-67.29 / CA-67.31 — classify grava sugestão sem aprovar', async () => {
    const missingCnpj = await request(app.getHttpServer())
      .post('/api/v1/classify/cclasstrib')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'classify-missing')
      .send({
        ncm: '22030000',
        cfop: '5102',
        xProd: 'Cerveja artesanal',
      });
    expect(missingCnpj.status).toBe(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/classify/cclasstrib')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'classify-1')
      .send({
        clientCnpj,
        ncm: '22030000',
        cfop: '5102',
        xProd: 'Cerveja artesanal API',
      });
    expect(res.status).toBe(200);
    expect(['AI_SUGGESTED', 'MANUAL_REVIEW', 'APPROVED']).toContain(
      res.body.catalogStatus,
    );
    expect(res.body.catalogStatus).not.toBe('APPROVED');
    expect(res.body.meta.disclaimer).toBe(CRC_DISCLAIMER);

    const catalog = await admin.clientProductCatalog.findUnique({
      where: { id: res.body.catalogId },
    });
    expect(catalog?.status).not.toBe('APPROVED');
    expect(catalog?.approvedCst).toBeNull();

    const audit = await admin.auditLog.findFirst({
      where: {
        tenantId,
        action: 'PUBLIC_API_CLASSIFY_SUGGESTED',
        actorType: 'API_KEY',
        actorId: apiKeyId,
      },
    });
    expect(audit).toBeTruthy();
  });

  it('CA-67.34 — PAST_DUE bloqueia batches/classify e libera GET/xml', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'PAST_DUE' },
    });

    const getOk = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(getOk.status).toBe(200);

    const xmlOk = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'past-due-xml')
      .send({
        xmlUtf8: buildXml('35260111222333000181550010000000011000000008', 1),
        clientCnpj,
      });
    expect(xmlOk.status).toBe(200);

    const batchDenied = await request(app.getHttpServer())
      .post('/api/v1/audits/batches')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'past-due-batch')
      .field('clientCnpj', clientCnpj)
      .field('competence', '2026-01')
      .attach(
        'file',
        Buffer.from(
          buildXml('35260111222333000181550010000000011000000009', 1),
          'utf8',
        ),
        'nota.xml',
      );
    expect(batchDenied.status).toBe(403);
    expect(batchDenied.body.code).toBe(ErrorCodes.TENANT_PAST_DUE);

    // CA-67.9 — revogação permitida em PAST_DUE; criação bloqueada
    const createDenied = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ name: 'x', scopes: ['audits:read'] });
    expect(createDenied.status).toBe(403);
    expect(createDenied.body.code).toBe(ErrorCodes.TENANT_PAST_DUE);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
  });

  it('CA-67.35 — SUSPENDED bloqueia toda /api/v1', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'SUSPENDED' },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
  });

  it('CA-67.35b — CANCELED após current_period_end → TENANT_ACCESS_DENIED; dentro do período → FULL', async () => {
    const pastEnd = new Date(Date.now() - 60_000);
    const futureEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const sub = await admin.subscription.create({
      data: {
        tenantId,
        planId: planStarterId,
        status: 'CANCELED',
        currentPeriodEnd: pastEnd,
        asaasCustomerId: `cus_pub_${suffix}`,
        asaasSubId: `sub_pub_${suffix}`,
      },
    });

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'CANCELED' },
    });

    const blocked = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe(ErrorCodes.TENANT_ACCESS_DENIED);

    await admin.subscription.update({
      where: { id: sub.id },
      data: { currentPeriodEnd: futureEnd },
    });

    const allowed = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(allowed.status).toBe(200);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE' },
    });
    await admin.subscription.delete({ where: { id: sub.id } });
  });

  it('QA N1 — cota XML atômica sob concorrência (1×202 + 5×402)', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxXmlsMonth: 1 } },
    });
    // Zera uso do mês: batches anteriores com totalFiles > 0 contam na cota.
    await admin.xmlBatch.updateMany({
      where: { tenantId },
      data: { totalFiles: 0 },
    });

    const xml = buildXml('35260111222333000181550010000000011000000020', 1);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(app.getHttpServer())
          .post('/api/v1/audits/batches')
          .set('X-API-Key', apiKeyRaw)
          .set('Idempotency-Key', `quota-race-${i}-${suffix}`)
          .field('clientCnpj', clientCnpj)
          .field('competence', '2026-01')
          .attach('file', Buffer.from(xml, 'utf8'), `race-${i}.xml`),
      ),
    );

    const accepted = results.filter((r) => r.status === 202);
    const denied = results.filter((r) => r.status === 402);
    expect(accepted).toHaveLength(1);
    expect(denied).toHaveLength(5);
    for (const r of denied) {
      expect(r.body.code).toBe(ErrorCodes.TENANT_QUOTA_EXCEEDED);
    }

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('QA N2 — JSON xmlUtf8 > 10 MiB → 413 BATCH_TOO_LARGE (parser 14 MiB)', async () => {
    const hugeXml = `${'a'.repeat(10 * 1024 * 1024 + 1)}`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'json-too-large')
      .send({ xmlUtf8: hugeXml, clientCnpj });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(String(res.body.message)).toMatch(/10 MiB/i);
    expect(String(res.body.message)).not.toMatch(/14 MB/i);
  });

  it('QA E2E — page=0 devolve mensagem em português', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/api-keys?page=0')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    const issues = (res.body.details?.issues ?? []) as Array<{
      message: string;
    }>;
    expect(issues.some((i) => /página|mínimo 1/i.test(i.message))).toBe(true);
    expect(
      issues.every(
        (i) => !/greater than or equal|Number must be/i.test(i.message),
      ),
    ).toBe(true);
  });

  it('QA B2 — Idempotency-Key vazio → VALIDATION_FAILED', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', '')
      .send({
        xmlUtf8: buildXml('35260111222333000181550010000000011000000011', 1),
        clientCnpj,
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
  });

  it('QA B3 — XML multipart > 10 MiB → BATCH_TOO_LARGE', async () => {
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0x61);
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'too-large-xml')
      .attach('file', oversized, 'huge.xml');
    expect(res.status).toBe(413);
    expect(res.body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(res.body.correlationId).toBeTruthy();
    expect(res.body.correlationId).not.toBe('unknown');
  });

  it('QA B4 — :id não-UUID → 400 VALIDATION_FAILED', async () => {
    const batchRes = await request(app.getHttpServer())
      .get('/api/v1/audits/batches/nao-e-um-uuid')
      .set('X-API-Key', apiKeyRaw);
    expect(batchRes.status).toBe(400);
    expect(batchRes.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(String(batchRes.body.message)).toMatch(/UUID/i);

    const keyRes = await request(app.getHttpServer())
      .delete('/api/api-keys/nao-e-um-uuid')
      .set('Cookie', cookieHeader(ownerCookies));
    expect(keyRes.status).toBe(400);
    expect(keyRes.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
  });

  it('QA E2E3 — details de validação em português', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ name: '', scopes: [], rateLimitRpm: 1 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    const issues = (res.body.details?.issues ?? []) as Array<{
      message: string;
    }>;
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue.message).not.toMatch(
        /Required|Invalid enum value|Unrecognized key|at least 1 character/i,
      );
    }
  });

  it('QA E2E4 — JSON malformado → 400 PT com correlationId real', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'bad-json-1')
      .set('Content-Type', 'application/json')
      .send('{');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(res.body.message).toBe('JSON inválido no corpo da requisição');
    expect(res.body.correlationId).toBeTruthy();
    expect(res.body.correlationId).not.toBe('unknown');
  });

  it('QA E2E — JSON {"xmlUtf8": e abc → 400 PT (entity.parse.failed)', async () => {
    const truncated = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'bad-json-xmlUtf8')
      .set('Content-Type', 'application/json')
      .send('{"xmlUtf8":');
    expect(truncated.status).toBe(400);
    expect(truncated.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(truncated.body.message).toBe('JSON inválido no corpo da requisição');
    expect(truncated.body.correlationId).toBeTruthy();
    expect(truncated.body.correlationId).not.toBe('unknown');

    const plain = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'bad-json-abc')
      .set('Content-Type', 'application/json')
      .send('abc');
    expect(plain.status).toBe(400);
    expect(plain.body.code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect(plain.body.message).toBe('JSON inválido no corpo da requisição');
    expect(plain.body.correlationId).toBeTruthy();
    expect(plain.body.correlationId).not.toBe('unknown');
  });

  it('QA O5 — login > 100 KiB → 413 (limite global); audits/xml ~2 MiB passa', async () => {
    const oversizedLogin = {
      email: ownerEmail,
      password: 'x'.repeat(110 * 1024),
    };
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(oversizedLogin));
    expect(login.status).toBe(413);
    expect(login.body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(login.body.message).toBe(
      'Corpo da requisição excede o limite de 100 KB',
    );
    expect(login.body.correlationId).toBeTruthy();

    const pad = 'A'.repeat(2 * 1024 * 1024);
    const xml2m = buildXml(
      '35260111222333000181550010000000011000000021',
      1,
    ).replace('Produto API Publica', `Produto API Publica ${pad}`);
    expect(Buffer.byteLength(xml2m, 'utf8')).toBeGreaterThan(2 * 1024 * 1024);
    expect(Buffer.byteLength(xml2m, 'utf8')).toBeLessThan(10 * 1024 * 1024);

    const audit = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'o5-xml-2mib')
      .send({ xmlUtf8: xml2m, clientCnpj });
    expect(audit.status).not.toBe(413);
    expect(audit.status).toBe(200);
    expect(audit.body.persisted).toBe(false);
  });

  it('QA E2E — audits/xml JSON > 14 MB → 413 mensagem 14 MB', async () => {
    const huge = `{"xmlUtf8":"${'x'.repeat(15 * 1024 * 1024)}","clientCnpj":"${clientCnpj}"}`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/audits/xml')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'json-body-15mib')
      .set('Content-Type', 'application/json')
      .send(huge);
    expect(res.status).toBe(413);
    expect(res.body.code).toBe(ErrorCodes.BATCH_TOO_LARGE);
    expect(res.body.message).toBe(
      'Corpo da requisição excede o limite de 14 MB',
    );
    expect(res.body.correlationId).toBeTruthy();
    expect(res.body.correlationId).not.toBe('unknown');
  });

  it('QA E2E — rota inexistente → 404 NOT_FOUND em português', async () => {
    const res = await request(app.getHttpServer()).get('/api/inexistente');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(ErrorCodes.NOT_FOUND);
    expect(res.body.message).toBe('Rota não encontrada.');
    expect(res.body.correlationId).toBeTruthy();
    expect(res.body.correlationId).not.toBe('unknown');

    const withJson = await request(app.getHttpServer()).get(
      '/api/qualquer-json',
    );
    expect(withJson.status).toBe(404);
    expect(withJson.body.code).toBe(ErrorCodes.NOT_FOUND);
    expect(withJson.body.message).toBe('Rota não encontrada.');
  });

  it('QA O1 — classify com créditos esgotados não cria PENDING_AI órfã', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxAiCredits: 0 } },
    });

    const before = await admin.clientProductCatalog.count({
      where: { tenantId, status: 'PENDING_AI' },
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/classify/cclasstrib')
      .set('X-API-Key', apiKeyRaw)
      .set('Idempotency-Key', 'classify-no-credits')
      .send({
        clientCnpj,
        ncm: '22030000',
        cfop: '5102',
        xProd: `Produto sem credito QA ${suffix}`,
      });
    expect(res.status).toBe(402);
    expect(res.body.code).toBe(ErrorCodes.AI_CREDITS_INSUFFICIENT);

    const after = await admin.clientProductCatalog.count({
      where: { tenantId, status: 'PENDING_AI' },
    });
    expect(after).toBe(before);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('QA O3 — 429 inclui Retry-After', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ name: 'rl-qa', scopes: ['audits:read'] });
    expect(created.status).toBe(201);
    const raw = created.body.apiKey as string;
    const keyId = created.body.id as string;

    await admin.apiKey.update({
      where: { id: keyId },
      data: { rateLimitRpm: 1 },
    });

    const first = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', raw);
    expect(first.status).toBe(200);

    const limited = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', raw);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeTruthy();
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    await admin.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date() },
    });
  });

  it('QA E2E7 — API_KEY_NOT_FOUND no catálogo e no 404', async () => {
    expect(ErrorCodes.API_KEY_NOT_FOUND).toBe('API_KEY_NOT_FOUND');
    const res = await request(app.getHttpServer())
      .delete(`/api/api-keys/${randomUUID()}`)
      .set('Cookie', cookieHeader(ownerCookies));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(ErrorCodes.API_KEY_NOT_FOUND);
  });

  it('CA-67.6 — revogação lógica 204 e 401 seguinte', async () => {
    const revoked = await request(app.getHttpServer())
      .delete(`/api/api-keys/${apiKeyId}`)
      .set('Cookie', cookieHeader(ownerCookies));
    expect(revoked.status).toBe(204);

    const row = await admin.apiKey.findUnique({ where: { id: apiKeyId } });
    expect(row?.revokedAt).toBeTruthy();

    const after = await request(app.getHttpServer())
      .get(`/api/v1/clients/${clientCnpj}/risk-summary?competence=2026-01`)
      .set('X-API-Key', apiKeyRaw);
    expect(after.status).toBe(401);
  });

  it('CA-67.7 — revogar chave de outro tenant → 404', async () => {
    const foreignKey = await admin.apiKey.create({
      data: {
        tenantId: tenantBId,
        name: 'Foreign',
        keyPrefix: `fp_live_${suffix}`.slice(0, 16),
        keyHash: `hash-foreign-${suffix}`,
        scopes: ['audits:read'],
        createdBy: (await admin.tenantUser.findFirst({
          where: { tenantId: tenantBId },
        }))!.id,
      },
    });

    const res = await request(app.getHttpServer())
      .delete(`/api/api-keys/${foreignKey.id}`)
      .set('Cookie', cookieHeader(ownerCookies));
    expect(res.status).toBe(404);

    const still = await admin.apiKey.findUnique({ where: { id: foreignKey.id } });
    expect(still?.revokedAt).toBeNull();
  });

  it('CA-67.40 / QA O2 — OpenAPI só v1 em /api/docs-json', async () => {
    const { buildPublicApiOpenApiDocument } = await import(
      '../src/modules/public-api/openapi'
    );
    const document = buildPublicApiOpenApiDocument(app);
    expect(document.paths['/api/v1/audits/xml']).toBeTruthy();
    expect(document.paths['/api/v1/audits/batches']).toBeTruthy();
    expect(document.paths['/api/auth/login']).toBeUndefined();
    expect(Object.keys(document.paths ?? {})).toHaveLength(5);
    const batchesPost = document.paths['/api/v1/audits/batches']?.post;
    expect(batchesPost?.responses?.['401']).toBeTruthy();
    expect(batchesPost?.responses?.['429']).toBeTruthy();
    expect(batchesPost?.requestBody).toBeTruthy();
    expect(JSON.stringify(batchesPost?.security)).toContain('X-API-Key');
    expect(JSON.stringify(batchesPost?.security)).toContain('Idempotency-Key');
    // Um único objeto de security = AND (não OR de schemes).
    expect(batchesPost?.security).toHaveLength(1);

    const json = await request(app.getHttpServer()).get('/api/docs-json');
    expect(json.status).toBe(200);
    expect(json.body.paths['/api/v1/audits/xml']).toBeTruthy();
    expect(json.body.paths['/api/auth/login']).toBeUndefined();
    expect(Object.keys(json.body.paths ?? {}).every((p) =>
      String(p).startsWith('/api/v1/'),
    )).toBe(true);
  });
});
