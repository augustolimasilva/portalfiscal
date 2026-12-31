import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { generateSecret, generateSync } from 'otplib';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { StorageService } from '../src/modules/ingestion/storage.service';
import { ReportPdfProcessor } from '../src/modules/reports/report-pdf.processor';
import { cookieHeader, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;
const databaseUrl = process.env.DATABASE_URL;

if (!migrationUrl || !platformUrl || !databaseUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL, DATABASE_PLATFORM_URL e DATABASE_URL são obrigatórios',
  );
}

describe('Sprint 5 — Reports download (#50 + #66)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let appUserDb: PrismaClient;
  let crypto: CryptoService;
  let storage: StorageService;

  const suffix = randomUUID().slice(0, 8);
  const password = 'SenhaForte10!';
  const ownerEmail = `s5-owner-${suffix}@example.com`;
  const adminEmail = `s5-admin-${suffix}@example.com`;
  const analystEmail = `s5-analyst-${suffix}@example.com`;
  const viewerEmail = `s5-viewer-${suffix}@example.com`;
  const ownerBEmail = `s5-owner-b-${suffix}@example.com`;
  const platformEmail = `s5-support-${suffix}@fiscospulse.internal`;

  let tenantAId = '';
  let tenantBId = '';
  let clientAId = '';
  let clientBId = '';
  let ownerAId = '';
  let fiscalRuleVersionId = '';
  let ownerCookies: Record<string, string> = {};
  let adminCookies: Record<string, string> = {};
  let analystCookies: Record<string, string> = {};
  let viewerCookies: Record<string, string> = {};
  let ownerBCookies: Record<string, string> = {};
  let platformCookies: Record<string, string> = {};
  let platformUserId = '';
  let totpSecret = '';

  const localRoot = `/tmp/saas-fiscal-s5-${suffix}`;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';
    process.env.STORAGE_MODE = 'local';
    process.env.LOCAL_STORAGE_ROOT = localRoot;
    process.env.CAPTURE_ADAPTER_MODE = 'mock';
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
    appUserDb = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await admin.$connect();
    await appUserDb.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    crypto = app.get(CryptoService);
    storage = app.get(StorageService);

    totpSecret = generateSecret();
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const support = await admin.platformUser.create({
      data: {
        email: platformEmail,
        name: 'Support S5',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
        totpSecretEnc: crypto.encrypt(totpSecret),
        totpEnabled: true,
      },
    });
    platformUserId = support.id;

    const registerA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: ownerEmail,
        password,
        ownerName: 'Owner S5 A',
        officeName: `Escritorio S5 A ${suffix}`,
        cnpj: '11222333000181',
      })
      .expect(201);
    ownerCookies = parseCookies(registerA);
    tenantAId = registerA.body.tenant.id as string;
    ownerAId = registerA.body.user.id as string;

    const registerB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: ownerBEmail,
        password,
        ownerName: 'Owner S5 B',
        officeName: `Escritorio S5 B ${suffix}`,
        cnpj: '22333444000192',
      })
      .expect(201);
    ownerBCookies = parseCookies(registerB);
    tenantBId = registerB.body.tenant.id as string;

    const clientA = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '33444555000143',
        razaoSocial: 'Cliente A S5',
        taxRegime: 'LUCRO_PRESUMIDO',
      })
      .expect(201);
    clientAId = clientA.body.id as string;

    const clientB = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerBCookies))
      .send({
        cnpj: '44555666000154',
        razaoSocial: 'Cliente B S5',
        taxRegime: 'LUCRO_REAL',
      })
      .expect(201);
    clientBId = clientB.body.id as string;

    const inviteAdmin = await request(app.getHttpServer())
      .post('/api/tenants/users/invite')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ email: adminEmail, name: 'Admin S5', role: 'FISCAL_ADMIN' })
      .expect(201);
    const acceptAdmin = await request(app.getHttpServer())
      .post('/api/auth/invites/accept')
      .send({ token: inviteAdmin.body.inviteToken, password })
      .expect(201);
    adminCookies = parseCookies(acceptAdmin);

    const inviteAnalyst = await request(app.getHttpServer())
      .post('/api/tenants/users/invite')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ email: analystEmail, name: 'Analyst S5', role: 'FISCAL_ANALYST' })
      .expect(201);
    const acceptAnalyst = await request(app.getHttpServer())
      .post('/api/auth/invites/accept')
      .send({ token: inviteAnalyst.body.inviteToken, password })
      .expect(201);
    analystCookies = parseCookies(acceptAnalyst);
    const analystRow = await admin.tenantUser.findFirst({
      where: { tenantId: tenantAId, email: analystEmail },
    });
    if (!analystRow) {
      throw new Error('analista não encontrado após aceite do convite');
    }

    await request(app.getHttpServer())
      .post(`/api/clients/${clientAId}/assignments`)
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ userId: analystRow.id })
      .expect(201);

    const inviteViewer = await request(app.getHttpServer())
      .post('/api/tenants/users/invite')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ email: viewerEmail, name: 'Viewer S5', role: 'VIEWER' })
      .expect(201);
    const acceptViewer = await request(app.getHttpServer())
      .post('/api/auth/invites/accept')
      .send({ token: inviteViewer.body.inviteToken, password })
      .expect(201);
    viewerCookies = parseCookies(acceptViewer);

    const active = await admin.fiscalRuleVersion.findFirst({
      where: { isActive: true },
      orderBy: { deployedAt: 'desc' },
    });
    if (!active) {
      throw new Error('fiscal_rule_version ativa ausente após boot mock');
    }
    fiscalRuleVersionId = active.id;

    const loginPlatform = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: platformEmail, password })
      .expect(201);
    const verify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({
        challengeToken: loginPlatform.body.challengeToken,
        code: generateSync({ secret: totpSecret }),
      })
      .expect(201);
    platformCookies = parseCookies(verify);
  }, 180_000);

  afterAll(async () => {
    const tenantIds = [tenantAId, tenantBId].filter(Boolean);
    if (tenantIds.length) {
      await admin.supportImpersonation.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await admin.report.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await admin.auditLog.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await admin.clientAssignment.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await admin.client.deleteMany({ where: { tenantId: { in: tenantIds } } });
      await admin.tenantUser.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await admin.subscription.deleteMany({
        where: { tenantId: { in: tenantIds } },
      });
      await admin.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    }
    await admin.platformUser.deleteMany({ where: { email: platformEmail } });
    await admin.auditLog.deleteMany({
      where: { actorId: { in: [platformUserId, platformEmail] } },
    });
    await admin.$disconnect();
    await appUserDb.$disconnect();
    await app.close();
  });

  async function seedReport(input: {
    tenantId: string;
    clientId: string;
    deliveryStatus:
      | 'QUEUED'
      | 'GENERATED'
      | 'DOWNLOADED'
      | 'SENT_WHATSAPP'
      | 'SENT_EMAIL';
    withFile?: boolean;
  }) {
    const reportId = randomUUID();
    const r2FileKey = `${input.tenantId}/${input.clientId}/2026-12/reports/${reportId}.pdf`;
    await admin.report.create({
      data: {
        id: reportId,
        tenantId: input.tenantId,
        clientId: input.clientId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Relatório S5',
        r2FileKey,
        fiscalRuleVersionId,
        generatedBy: ownerAId || platformUserId,
        deliveryStatus: input.deliveryStatus,
        version: 1,
        metadataJson: {
          outputFormat: 'pdf',
          kpis: [],
          bodyLines: [],
        },
      },
    });
    if (input.withFile !== false && input.deliveryStatus !== 'QUEUED') {
      const pdf = Buffer.from(
        `%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n${CRC_DISCLAIMER}\nfiscal_rule_version_id: ${fiscalRuleVersionId}\n`,
      );
      await storage.putObject(r2FileKey, pdf, 'application/pdf');
    }
    return { reportId, r2FileKey };
  }

  async function countDownloads(reportId: string, tenantId?: string) {
    return admin.auditLog.count({
      where: {
        action: 'REPORT_DOWNLOADED',
        targetId: reportId,
        ...(tenantId ? { tenantId } : {}),
      },
    });
  }

  it('CA-50.1/2/3 — Dono, FISCAL_ADMIN e Analista promovem GENERATED → DOWNLOADED', async () => {
    const ownerReport = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    const ownerDl = await request(app.getHttpServer())
      .get(`/api/reports/${ownerReport.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);
    expect(ownerDl.body.url).toBeTruthy();
    expect(ownerDl.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
    expect(ownerDl.body.meta.fiscalRuleVersionId).toBe(fiscalRuleVersionId);
    expect(CRC_DISCLAIMER).toContain('CRC');

    const afterOwner = await admin.report.findUnique({
      where: { id: ownerReport.reportId },
    });
    expect(afterOwner?.deliveryStatus).toBe('DOWNLOADED');
    const ownerAudit = await admin.auditLog.findFirst({
      where: {
        action: 'REPORT_DOWNLOADED',
        targetId: ownerReport.reportId,
        actorType: 'TENANT_USER',
        actorId: ownerAId,
      },
    });
    expect(ownerAudit).toBeTruthy();

    const adminReport = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    await request(app.getHttpServer())
      .get(`/api/reports/${adminReport.reportId}/download`)
      .set('Cookie', cookieHeader(adminCookies))
      .expect(200);
    expect(
      (
        await admin.report.findUnique({ where: { id: adminReport.reportId } })
      )?.deliveryStatus,
    ).toBe('DOWNLOADED');

    const analystReport = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    await request(app.getHttpServer())
      .get(`/api/reports/${analystReport.reportId}/download`)
      .set('Cookie', cookieHeader(analystCookies))
      .expect(200);
    expect(
      (
        await admin.report.findUnique({
          where: { id: analystReport.reportId },
        })
      )?.deliveryStatus,
    ).toBe('DOWNLOADED');
  });

  it('CA-50.5/6/8 — SENT_* permanece; VIEWER não altera status', async () => {
    for (const status of [
      'SENT_WHATSAPP',
      'SENT_EMAIL',
      'GENERATED',
      'DOWNLOADED',
    ] as const) {
      const report = await seedReport({
        tenantId: tenantAId,
        clientId: clientAId,
        deliveryStatus: status,
      });
      await request(app.getHttpServer())
        .get(`/api/reports/${report.reportId}/download`)
        .set('Cookie', cookieHeader(viewerCookies))
        .expect(200);
      const row = await admin.report.findUnique({
        where: { id: report.reportId },
      });
      expect(row?.deliveryStatus).toBe(status);
    }

    const sent = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'SENT_WHATSAPP',
    });
    await request(app.getHttpServer())
      .get(`/api/reports/${sent.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);
    expect(
      (await admin.report.findUnique({ where: { id: sent.reportId } }))
        ?.deliveryStatus,
    ).toBe('SENT_WHATSAPP');

    const emailed = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'SENT_EMAIL',
    });
    await request(app.getHttpServer())
      .get(`/api/reports/${emailed.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);
    expect(
      (await admin.report.findUnique({ where: { id: emailed.reportId } }))
        ?.deliveryStatus,
    ).toBe('SENT_EMAIL');
  });

  it('CA-50.7/9/25 — QUEUED → 409 REPORT_NOT_READY', async () => {
    const queued = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'QUEUED',
      withFile: false,
    });
    const res = await request(app.getHttpServer())
      .get(`/api/reports/${queued.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(409);
    expect(res.body.code).toBe('REPORT_NOT_READY');
    expect(res.body.url).toBeUndefined();
    expect(res.body.correlationId).toBeTruthy();
    expect(await countDownloads(queued.reportId)).toBe(0);

    const viewerRes = await request(app.getHttpServer())
      .get(`/api/reports/${queued.reportId}/download`)
      .set('Cookie', cookieHeader(viewerCookies))
      .expect(409);
    expect(viewerRes.body.code).toBe('REPORT_NOT_READY');
  });

  it('CA-50.10/13 — tenant B não vê relatório A; auditoria isolada por RLS', async () => {
    const report = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    await request(app.getHttpServer())
      .get(`/api/reports/${report.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(200);

    const cross = await request(app.getHttpServer())
      .get(`/api/reports/${report.reportId}/download`)
      .set('Cookie', cookieHeader(ownerBCookies))
      .expect(404);
    expect(cross.body.code).toBe('REPORT_NOT_FOUND');

    await appUserDb.$executeRawUnsafe(
      `SELECT set_config('app.tenant_id', $1, true)`,
      tenantBId,
    );
    const leaked = await appUserDb.auditLog.findMany({
      where: { action: 'REPORT_DOWNLOADED', targetId: report.reportId },
    });
    expect(leaked).toHaveLength(0);
  });

  it('CA-50.11 — UUID inválido → 400 PT; UUID inexistente → 404', async () => {
    const bad = await request(app.getHttpServer())
      .get('/api/reports/not-a-uuid/download')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
    expect(bad.body.message).toMatch(/UUID válido/i);
    expect(bad.body.message).not.toMatch(/Validation failed/i);
    expect(bad.body.correlationId).toBeTruthy();
    await request(app.getHttpServer())
      .get(`/api/reports/${randomUUID()}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(404);
  });

  it('CA-50.14/15 — analista fora da carteira 403; VIEWER não gera', async () => {
    await admin.tenant.update({
      where: { id: tenantAId },
      data: { openQueueEnabled: false },
    });
    const otherClient = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '55666777000165',
        razaoSocial: 'Fora da carteira',
        taxRegime: 'MEI',
      })
      .expect(201);
    const report = await seedReport({
      tenantId: tenantAId,
      clientId: otherClient.body.id as string,
      deliveryStatus: 'GENERATED',
    });
    const denied = await request(app.getHttpServer())
      .get(`/api/reports/${report.reportId}/download`)
      .set('Cookie', cookieHeader(analystCookies))
      .expect(403);
    expect(denied.body.code).toBe('CLIENT_NOT_ASSIGNED');
    expect(await countDownloads(report.reportId)).toBe(0);

    await request(app.getHttpServer())
      .post('/api/reports/generate')
      .set('Cookie', cookieHeader(viewerCookies))
      .send({
        clientId: clientAId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        reconciliationId: randomUUID(),
      })
      .expect(403);
  });

  it('CA-50.16 — plataforma sem impersonação → AUTH_CROSS_REALM', async () => {
    const report = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    // Encerrar qualquer impersonação residual
    await request(app.getHttpServer())
      .post('/api/admin/impersonate/end')
      .set('Cookie', cookieHeader(platformCookies));

    const res = await request(app.getHttpServer())
      .get(`/api/reports/${report.reportId}/download`)
      .set('Cookie', cookieHeader(platformCookies));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('AUTH_CROSS_REALM');
  });

  it('CA-50.24 — arquivo ausente → 409 REPORT_NOT_READY', async () => {
    const report = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
      withFile: false,
    });
    const res = await request(app.getHttpServer())
      .get(`/api/reports/${report.reportId}/download`)
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(409);
    expect(res.body.code).toBe('REPORT_NOT_READY');
    expect(await countDownloads(report.reportId)).toBe(0);
  });

  it('CA-66.1/2/4/6/9/10 — impersonação baixa sem alterar status; audita PLATFORM_USER', async () => {
    const generated = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });

    const startedRo = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantAId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #5001 - download READ_ONLY S5' })
      .expect(201);

    const dlRo = await request(app.getHttpServer())
      .get(`/api/reports/${generated.reportId}/download`)
      .set('Cookie', cookieHeader(platformCookies))
      .expect(200);
    expect(dlRo.body.url).toBeTruthy();
    expect(
      (await admin.report.findUnique({ where: { id: generated.reportId } }))
        ?.deliveryStatus,
    ).toBe('GENERATED');

    const auditRo = await admin.auditLog.findFirst({
      where: {
        action: 'REPORT_DOWNLOADED',
        targetId: generated.reportId,
        actorType: 'PLATFORM_USER',
        actorId: platformUserId,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRo).toBeTruthy();
    const payloadRo = auditRo?.payloadJson as Record<string, unknown>;
    expect(payloadRo.impersonationId).toBe(startedRo.body.id);

    await request(app.getHttpServer())
      .post('/api/reports/generate')
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        clientId: clientAId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        reconciliationId: randomUUID(),
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/admin/impersonate/end')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(201);

    const startedDiag = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantAId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        reason: 'Ticket #5002 - download DIAGNOSTIC_RETRY S5',
        mode: 'DIAGNOSTIC_RETRY',
      })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/reports/${generated.reportId}/download`)
      .set('Cookie', cookieHeader(platformCookies))
      .expect(200);
    expect(
      (await admin.report.findUnique({ where: { id: generated.reportId } }))
        ?.deliveryStatus,
    ).toBe('GENERATED');

    const auditDiag = await admin.auditLog.findFirst({
      where: {
        action: 'REPORT_DOWNLOADED',
        targetId: generated.reportId,
        actorType: 'PLATFORM_USER',
        actorId: platformUserId,
      },
      orderBy: { createdAt: 'desc' },
    });
    const payloadDiag = auditDiag?.payloadJson as Record<string, unknown>;
    expect(payloadDiag.impersonationId).toBe(startedDiag.body.id);

    const badTenantUser = await admin.auditLog.findMany({
      where: {
        action: 'REPORT_DOWNLOADED',
        targetId: generated.reportId,
        actorType: 'TENANT_USER',
        actorId: platformUserId,
      },
    });
    expect(badTenantUser).toHaveLength(0);

    const queued = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'QUEUED',
      withFile: false,
    });
    const notReady = await request(app.getHttpServer())
      .get(`/api/reports/${queued.reportId}/download`)
      .set('Cookie', cookieHeader(platformCookies))
      .expect(409);
    expect(notReady.body.code).toBe('REPORT_NOT_READY');

    await request(app.getHttpServer())
      .post('/api/reports/generate')
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        clientId: clientAId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        reconciliationId: randomUUID(),
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/admin/impersonate/end')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(201);
  });

  it('CA-66.7/8 — outro tenant em impersonação 404; sessão encerrada 403', async () => {
    const reportA = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });

    await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantBId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #5003 - impersonar tenant B S5' })
      .expect(201);

    const cross = await request(app.getHttpServer())
      .get(`/api/reports/${reportA.reportId}/download`)
      .set('Cookie', cookieHeader(platformCookies))
      .expect(404);
    expect(cross.body.code).toBe('REPORT_NOT_FOUND');

    await request(app.getHttpServer())
      .post('/api/admin/impersonate/end')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(201);

    const started = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantAId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #5004 - expirar sessão S5' })
      .expect(201);

    // Token de escritório com impersonationId (caminho loadActiveImpersonation).
    const jwt = await import('jsonwebtoken');
    const expiredTenantAccess = jwt.default.sign(
      {
        typ: 'tenant_access',
        sub: platformUserId,
        tenantId: tenantAId,
        role: 'TENANT_OWNER',
        email: platformEmail,
        impersonationId: started.body.id as string,
      },
      process.env.JWT_TENANT_ACCESS_SECRET!,
      { expiresIn: '15m' },
    );

    await admin.supportImpersonation.update({
      where: { id: started.body.id as string },
      data: { endedAt: new Date(), expiresAt: new Date(Date.now() - 60_000) },
    });

    const ended = await request(app.getHttpServer())
      .get(`/api/reports/${reportA.reportId}/download`)
      .set('Cookie', `fp_access=${expiredTenantAccess}`);
    expect(ended.status).toBe(403);
    expect(ended.body.code).toBe('IMPERSONATION_NOT_ACTIVE');
  });

  it('CA-50.12 — ReportPdfProcessor não cruza tenant', async () => {
    const reportA = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'QUEUED',
      withFile: false,
    });
    const processor = app.get(ReportPdfProcessor);
    await processor.process({
      data: { tenantId: tenantBId, reportId: reportA.reportId },
    } as never);

    const row = await admin.report.findUnique({
      where: { id: reportA.reportId },
    });
    expect(row?.deliveryStatus).toBe('QUEUED');
    expect(await storage.objectExists(reportA.r2FileKey)).toBe(false);
  });

  it('CA-50.21 — downloads concorrentes de GENERATED', async () => {
    const report = await seedReport({
      tenantId: tenantAId,
      clientId: clientAId,
      deliveryStatus: 'GENERATED',
    });
    const [a, b] = await Promise.all([
      request(app.getHttpServer())
        .get(`/api/reports/${report.reportId}/download`)
        .set('Cookie', cookieHeader(ownerCookies)),
      request(app.getHttpServer())
        .get(`/api/reports/${report.reportId}/download`)
        .set('Cookie', cookieHeader(adminCookies)),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(
      (await admin.report.findUnique({ where: { id: report.reportId } }))
        ?.deliveryStatus,
    ).toBe('DOWNLOADED');
    expect(await countDownloads(report.reportId, tenantAId)).toBe(2);
  });
});
