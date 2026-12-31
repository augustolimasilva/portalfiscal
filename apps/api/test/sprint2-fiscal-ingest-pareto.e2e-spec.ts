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
import { cookieHeader, mergeCookies, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

function buildXml(input: {
  accessKey44: string;
  scenario?: number;
  cst?: string;
  cClassTrib?: string;
  ncm?: string;
  cbs?: string;
  ibs?: string;
  hasIbscbs?: boolean;
  total?: string;
}): string {
  const marker = input.scenario ? `<!--scenario:${input.scenario}-->` : '';
  return `${marker}
<nfeSimulado>
  <accessKey44>${input.accessKey44}</accessKey44>
  <crt>3</crt>
  <issuerCnpj>11222333000181</issuerCnpj>
  <totalAmountBrl>${input.total ?? '1000.00'}</totalAmountBrl>
  <declaredCbsBrl>${input.cbs ?? '9.00'}</declaredCbsBrl>
  <declaredIbsBrl>${input.ibs ?? '1.00'}</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>Produto Teste</xProd>
    <ncm>${input.ncm ?? '22030000'}</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>${input.total ?? '1000.00'}</unitValueBrl>
    <totalValueBrl>${input.total ?? '1000.00'}</totalValueBrl>
    <cst>${input.cst ?? '000'}</cst>
    <cClassTrib>${input.cClassTrib ?? '000001'}</cClassTrib>
    <declaredCbsBrl>${input.cbs ?? '9.00'}</declaredCbsBrl>
    <declaredIbsBrl>${input.ibs ?? '1.00'}</declaredIbsBrl>
    <hasIbscbsGroup>${input.hasIbscbs === false ? 'false' : 'true'}</hasIbscbsGroup>
  </item>
</nfeSimulado>`;
}

async function waitForBatch(
  app: INestApplication,
  cookies: Record<string, string>,
  batchId: string,
  timeoutMs = 60_000,
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await request(app.getHttpServer())
      .get(`/api/batches/${batchId}`)
      .set('Cookie', cookieHeader(cookies));
    if (
      res.status === 200 &&
      ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'].includes(res.body.status)
    ) {
      return res.body as {
        id: string;
        status: string;
        processedFiles: number;
        totalFiles: number;
        failedFiles: number;
      };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timeout aguardando lote ${batchId}`);
}

describe('Sprint 2 — Auth hardening, ingestão e Pareto E2E', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let crypto: CryptoService;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `s2-owner-${suffix}@example.com`;
  const analystEmail = `s2-analyst-${suffix}@example.com`;
  const platformEmail = `s2-support-${suffix}@fiscospulse.internal`;
  const password = 'SenhaForte10!';

  let tenantId = '';
  let ownerCookies: Record<string, string> = {};
  let analystCookies: Record<string, string> = {};
  let platformCookies: Record<string, string> = {};
  let assignedClientId = '';
  let otherClientId = '';
  let platformUserId = '';
  let totpSecret = '';
  let batchId = '';
  let accessKey = '';
  let viewerEmail = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';
    process.env.STORAGE_MODE = 'local';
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
    process.env.TOTP_ISSUER = process.env.TOTP_ISSUER ?? 'FiscoPulse';

    admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
    await admin.$connect();

    const starter = await admin.plan.findFirst({
      where: { code: 'starter', active: true },
    });
    if (!starter) {
      await admin.plan.create({
        data: {
          code: 'starter',
          name: 'Starter',
          priceCents: 9900,
          maxClients: 10,
          maxXmlsMonth: 1000,
          maxAiCredits: 100,
          active: true,
        },
      });
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    crypto = app.get(CryptoService);

    totpSecret = generateSecret();
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const support = await admin.platformUser.create({
      data: {
        email: platformEmail,
        name: 'Support S2',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
        totpSecretEnc: crypto.encrypt(totpSecret),
        totpEnabled: true,
      },
    });
    platformUserId = support.id;

    const register = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: ownerEmail,
        password,
        ownerName: 'Owner S2',
        officeName: `Escritorio S2 ${suffix}`,
        cnpj: '33445566000177',
      })
      .expect(201);
    ownerCookies = parseCookies(register);
    tenantId = register.body.tenant.id as string;

    const inviteRes = await request(app.getHttpServer())
      .post('/api/tenants/users/invite')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        email: analystEmail,
        name: 'Analista S2',
        role: 'FISCAL_ANALYST',
      })
      .expect(201);

    const acceptRes = await request(app.getHttpServer())
      .post('/api/auth/invites/accept')
      .send({ token: inviteRes.body.inviteToken, password })
      .expect(201);
    analystCookies = parseCookies(acceptRes);

    const c1 = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '11222333000181',
        razaoSocial: 'Cliente Pareto A',
        taxRegime: 'LUCRO_PRESUMIDO',
      })
      .expect(201);
    assignedClientId = c1.body.id as string;

    const c2 = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '22333444000162',
        razaoSocial: 'Cliente Fora Carteira',
        taxRegime: 'LUCRO_REAL',
      })
      .expect(201);
    otherClientId = c2.body.id as string;

    const analyst = await admin.tenantUser.findFirst({
      where: { tenantId, email: analystEmail },
    });
    await request(app.getHttpServer())
      .post(`/api/clients/${assignedClientId}/assignments`)
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ userId: analyst!.id })
      .expect(201);
  }, 120_000);

  afterAll(async () => {
    if (tenantId) {
      await admin.fiscalFinding.deleteMany({ where: { tenantId } });
      await admin.invoiceItem.deleteMany({ where: { tenantId } });
      await admin.invoice.deleteMany({ where: { tenantId } });
      await admin.xmlBatch.deleteMany({ where: { tenantId } });
      await admin.clientProductCatalog.deleteMany({ where: { tenantId } });
      await admin.supportImpersonation.deleteMany({ where: { tenantId } });
      await admin.auditLog.deleteMany({ where: { tenantId } });
      await admin.clientAssignment.deleteMany({ where: { tenantId } });
      await admin.client.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    await admin.platformUser.deleteMany({
      where: { email: platformEmail },
    });
    await admin.$disconnect();
    await app.close();
  });

  describe('#17 auth hardening', () => {
    it('invites/accept bloqueia tenant SUSPENDED', async () => {
      const inviteEmail = `s2-suspended-${suffix}@example.com`;
      const inviteRes = await request(app.getHttpServer())
        .post('/api/tenants/users/invite')
        .set('Cookie', cookieHeader(ownerCookies))
        .send({
          email: inviteEmail,
          name: 'Convidado Suspenso',
          role: 'VIEWER',
        })
        .expect(201);

      await admin.tenant.update({
        where: { id: tenantId },
        data: { status: 'SUSPENDED' },
      });

      try {
        const denied = await request(app.getHttpServer())
          .post('/api/auth/invites/accept')
          .send({ token: inviteRes.body.inviteToken, password })
          .expect(403);
        expect(denied.body.code).toBe('TENANT_ACCESS_DENIED');
        const setCookie = denied.headers['set-cookie'];
        const cookieText = Array.isArray(setCookie)
          ? setCookie.join(';')
          : String(setCookie ?? '');
        expect(cookieText.includes('fp_access=')).toBe(false);
      } finally {
        await admin.tenant.update({
          where: { id: tenantId },
          data: { status: 'TRIAL' },
        });
      }
    });

    it('2fa/verify: OWNER em CANCELED autentica com sessão restrita', async () => {
      const secret = generateSecret();
      await admin.tenantUser.updateMany({
        where: { tenantId, email: ownerEmail },
        data: {
          totpEnabled: true,
          totpSecretEnc: crypto.encrypt(secret),
        },
      });

      try {
        const login = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email: ownerEmail, password })
          .expect(201);
        expect(login.body.requires2fa).toBe(true);

        await admin.tenant.update({
          where: { id: tenantId },
          data: { status: 'CANCELED' },
        });

        const verified = await request(app.getHttpServer())
          .post('/api/auth/2fa/verify')
          .send({
            challengeToken: login.body.challengeToken,
            code: generateSync({ secret }),
          })
          .expect(201);
        ownerCookies = mergeCookies(ownerCookies, verified);

        const me = await request(app.getHttpServer())
          .get('/api/auth/me')
          .set('Cookie', cookieHeader(ownerCookies))
          .expect(200);
        expect(me.body.tenant.accessLevel).toBe('BLOCKED');

        await request(app.getHttpServer())
          .get('/api/clients')
          .set('Cookie', cookieHeader(ownerCookies))
          .expect(403);
      } finally {
        await admin.tenant.update({
          where: { id: tenantId },
          data: { status: 'TRIAL' },
        });
        await admin.tenantUser.updateMany({
          where: { tenantId, email: ownerEmail },
          data: { totpEnabled: false, totpSecretEnc: null },
        });

        const relogin = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email: ownerEmail, password })
          .expect(201);
        ownerCookies = mergeCookies(ownerCookies, relogin);
      }
    });

    it('admin 2fa rejeita replay do mesmo challengeToken (jti)', async () => {
      const login = await request(app.getHttpServer())
        .post('/api/admin/auth/login')
        .send({ email: platformEmail, password })
        .expect(201);
      const challengeToken = login.body.challengeToken as string;
      const code = generateSync({ secret: totpSecret });

      const first = await request(app.getHttpServer())
        .post('/api/admin/auth/2fa')
        .send({ challengeToken, code })
        .expect(201);
      platformCookies = parseCookies(first);

      const replay = await request(app.getHttpServer())
        .post('/api/admin/auth/2fa')
        .send({ challengeToken, code })
        .expect(401);
      expect(replay.body.code).toBe('AUTH_CHALLENGE_REUSED');
    });
  });

  describe('review blockers', () => {
    it('upload com competence inválida retorna 400 VALIDATION_FAILED', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', 'INVALID_DATE')
        .attach('file', Buffer.from('<a/>'), 'nota.xml')
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('upload com filename path traversal não escapa do prefixo do lote', async () => {
      const xml = buildXml({
        accessKey44: '35260111222333000181550010000000991000000099',
        scenario: 1,
      });
      const upload = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach(
          'file',
          Buffer.from(xml, 'utf8'),
          '../../../../../../../../../tmp/pr24-path-traversal-proof.xml',
        )
        .expect(202);
      expect(upload.body.batchId).toBeTruthy();
      const { existsSync } = await import('node:fs');
      expect(existsSync('/tmp/pr24-path-traversal-proof.xml')).toBe(false);
    });
  });

  describe('#19 ingestão XML + workers + SSE', () => {
    it('upload XML retorna 202 e processa com dedupe', async () => {
      // Chave 100% numérica (44 dígitos) — letras do UUID quebrariam a chave fiscal.
      const numericSuffix = suffix.replace(/\D/g, '').padEnd(8, '0').slice(0, 8);
      accessKey = `35260111222333000181550010000000${numericSuffix}`.padEnd(
        44,
        '0',
      );
      expect(accessKey).toMatch(/^\d{44}$/);

      const xml = buildXml({
        accessKey44: accessKey,
        scenario: 2,
        cbs: '0.00',
        ibs: '0.00',
      });

      const upload = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach('file', Buffer.from(xml, 'utf8'), 'nota.xml')
        .expect(202);

      expect(upload.body.status).toBe('QUEUED');
      expect(upload.body.batchId).toBeTruthy();
      expect(upload.body.eventsUrl).toBe(
        `/api/batches/${upload.body.batchId}/events`,
      );
      batchId = upload.body.batchId as string;

      const done = await waitForBatch(app, ownerCookies, batchId);
      expect(['COMPLETED', 'PARTIAL_ERROR']).toContain(done.status);
      expect(done.totalFiles).toBe(1);

      // Deduplicação: reenvio da mesma chave
      const upload2 = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach('file', Buffer.from(xml, 'utf8'), 'nota-dup.xml')
        .expect(202);

      const done2 = await waitForBatch(app, ownerCookies, upload2.body.batchId);
      expect(['COMPLETED', 'PARTIAL_ERROR']).toContain(done2.status);

      const invoices = await admin.invoice.findMany({
        where: { tenantId, accessKey44: accessKey },
      });
      expect(invoices).toHaveLength(1);

      const findings = await admin.fiscalFinding.findMany({
        where: { tenantId, invoiceId: invoices[0]!.id },
      });
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every((f) => f.fiscalRuleVersionId)).toBe(true);
    }, 90_000);

    it('duas chaves com mesmo prefixo não colidem na deduplicação e preservam zeros fiscais', async () => {
      const prefix = '35260111222333000181';
      const keyA = `${prefix}550010000000011000000001`;
      const keyB = `${prefix}550010000000011000000002`;
      expect(keyA).toHaveLength(44);
      expect(keyB).toHaveLength(44);
      expect(keyA.slice(0, 20)).toBe(keyB.slice(0, 20));

      const buildReal = (accessKey44: string) => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe${accessKey44}" versao="4.00">
      <ide><cUF>35</cUF><cNF>00000001</cNF><mod>55</mod><serie>1</serie><nNF>1</nNF><dhEmi>2026-01-15T10:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>
      <emit><CNPJ>01234567000189</CNPJ><xNome>Emitente</xNome><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><cProd>1</cProd><xProd>Item</xProd><NCM>01012100</NCM><CFOP>5102</CFOP><qCom>1.0000</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
        <imposto><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><gIBSUF><vIBSUF>0.60</vIBSUF></gIBSUF><gIBSMun><vIBSMun>0.40</vIBSMun></gIBSMun><gCBS><vCBS>9.00</vCBS></gCBS></gIBSCBS></IBSCBS></imposto>
      </det>
      <total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
  <protNFe><infProt><chNFe>${accessKey44}</chNFe><cStat>100</cStat></infProt></protNFe>
</nfeProc>`;

      const uploadA = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach('file', Buffer.from(buildReal(keyA), 'utf8'), 'nfe-a.xml')
        .expect(202);
      const doneA = await waitForBatch(app, ownerCookies, uploadA.body.batchId);
      expect(['COMPLETED', 'PARTIAL_ERROR']).toContain(doneA.status);

      const uploadB = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach('file', Buffer.from(buildReal(keyB), 'utf8'), 'nfe-b.xml')
        .expect(202);
      const doneB = await waitForBatch(app, ownerCookies, uploadB.body.batchId);
      expect(['COMPLETED', 'PARTIAL_ERROR']).toContain(doneB.status);

      const invoices = await admin.invoice.findMany({
        where: { tenantId, accessKey44: { in: [keyA, keyB] } },
        include: { items: true },
        orderBy: { accessKey44: 'asc' },
      });
      expect(invoices).toHaveLength(2);
      expect(invoices.map((i) => i.accessKey44).sort()).toEqual(
        [keyA, keyB].sort(),
      );
      for (const invoice of invoices) {
        expect(invoice.accessKey44).toMatch(/^\d{44}$/);
        expect(invoice.accessKey44.includes('e')).toBe(false);
        expect(invoice.issuerCnpj).toBe('01234567000189');
        expect(invoice.items[0]?.ncm).toBe('01012100');
        expect(invoice.items[0]?.declaredCst).toBe('000');
        expect(invoice.items[0]?.declaredCclasstrib).toBe('000001');
      }
    }, 90_000);

    it('enviNFe com 2 NFe heterogêneas audita cada nota isoladamente (GREEN vs MISSING_IBSCBS)', async () => {
      const keyGreen = '35260111222333000181550010000000021000000001';
      const keyCritical = '35260111222333000181550010000000021000000002';
      expect(keyGreen).toHaveLength(44);
      expect(keyCritical).toHaveLength(44);

      const nfeGreen = `
  <NFe>
    <infNFe Id="NFe${keyGreen}" versao="4.00">
      <ide><cUF>35</cUF><cNF>00000001</cNF><mod>55</mod><serie>1</serie><nNF>1</nNF><dhEmi>2026-01-15T10:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>Emitente</xNome><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><cProd>1</cProd><xProd>Conforme</xProd><NCM>22030000</NCM><CFOP>5102</CFOP><qCom>1.0000</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
        <imposto>
          <IBSCBS>
            <CST>000</CST>
            <cClassTrib>000001</cClassTrib>
            <gIBSCBS>
              <gIBSUF><vIBSUF>0.60</vIBSUF></gIBSUF>
              <gIBSMun><vIBSMun>0.40</vIBSMun></gIBSMun>
              <gCBS><vCBS>9.00</vCBS></gCBS>
            </gIBSCBS>
          </IBSCBS>
        </imposto>
      </det>
      <total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>`;

      const nfeCritical = `
  <NFe>
    <infNFe Id="NFe${keyCritical}" versao="4.00">
      <ide><cUF>35</cUF><cNF>00000002</cNF><mod>55</mod><serie>1</serie><nNF>2</nNF><dhEmi>2026-01-15T11:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>Emitente</xNome><CRT>3</CRT></emit>
      <det nItem="1">
        <prod><cProd>2</cProd><xProd>Sem IBSCBS</xProd><NCM>22030000</NCM><CFOP>5102</CFOP><qCom>1.0000</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
        <imposto></imposto>
      </det>
      <total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>`;

      const envi = `<?xml version="1.0" encoding="UTF-8"?>
<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <idLote>1</idLote>
  ${nfeGreen}
  ${nfeCritical}
</enviNFe>`;

      const upload = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(ownerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-02')
        .attach('file', Buffer.from(envi, 'utf8'), 'lote-envi.xml')
        .expect(202);

      const done = await waitForBatch(app, ownerCookies, upload.body.batchId);
      expect(['COMPLETED', 'PARTIAL_ERROR']).toContain(done.status);

      const invoices = await admin.invoice.findMany({
        where: { tenantId, accessKey44: { in: [keyGreen, keyCritical] } },
        include: { items: true, findings: true },
      });
      expect(invoices).toHaveLength(2);

      const green = invoices.find((i) => i.accessKey44 === keyGreen);
      const critical = invoices.find((i) => i.accessKey44 === keyCritical);
      expect(green).toBeTruthy();
      expect(critical).toBeTruthy();

      expect(green!.items[0]?.declaredCbsBrl.toFixed(2)).toBe('9.00');
      expect(green!.items[0]?.declaredIbsBrl.toFixed(2)).toBe('1.00');
      expect(
        green!.findings.filter((f) =>
          ['OPEN', 'IN_REVIEW', 'MANUAL_REVIEW'].includes(f.status),
        ),
      ).toHaveLength(0);

      const missing = critical!.findings.filter(
        (f) =>
          f.code === 'MISSING_IBSCBS_GROUP' &&
          ['OPEN', 'IN_REVIEW', 'MANUAL_REVIEW'].includes(f.status),
      );
      expect(missing.length).toBeGreaterThan(0);
      expect(missing[0]?.severity).toBe('CRITICAL');

      const findingsApi = await request(app.getHttpServer())
        .get('/api/prioridades/findings')
        .query({ competence: '2026-02', pageSize: 100 })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);

      const paretoCritical = findingsApi.body.data.filter(
        (f: { invoiceId: string; code: string }) =>
          f.invoiceId === critical!.id && f.code === 'MISSING_IBSCBS_GROUP',
      );
      expect(paretoCritical.length).toBeGreaterThan(0);

      const paretoGreenNoise = findingsApi.body.data.filter(
        (f: { invoiceId: string }) => f.invoiceId === green!.id,
      );
      expect(paretoGreenNoise).toHaveLength(0);
    }, 90_000);

    it('VIEWER não faz upload; analista fora da carteira recebe CLIENT_NOT_ASSIGNED', async () => {
      viewerEmail = `s2-viewer-${suffix}@example.com`;
      const invite = await request(app.getHttpServer())
        .post('/api/tenants/users/invite')
        .set('Cookie', cookieHeader(ownerCookies))
        .send({ email: viewerEmail, name: 'Viewer', role: 'VIEWER' })
        .expect(201);
      const accepted = await request(app.getHttpServer())
        .post('/api/auth/invites/accept')
        .send({ token: invite.body.inviteToken, password })
        .expect(201);
      const viewerCookies = parseCookies(accepted);

      await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(viewerCookies))
        .field('clientId', assignedClientId)
        .field('competence', '2026-01')
        .attach('file', Buffer.from('<a/>'), 'a.xml')
        .expect(403);

      const denied = await request(app.getHttpServer())
        .post('/api/batches/upload')
        .set('Cookie', cookieHeader(analystCookies))
        .field('clientId', otherClientId)
        .field('competence', '2026-01')
        .attach(
          'file',
          Buffer.from(
            buildXml({
              accessKey44: '35260122333444000162550010000000011000000009',
            }),
          ),
          'x.xml',
        )
        .expect(403);
      expect(denied.body.code).toBe('CLIENT_NOT_ASSIGNED');
    });

    it('SSE de lote de outro tenant retorna 404', async () => {
      const other = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          email: `s2-other-${suffix}@example.com`,
          password,
          ownerName: 'Other Owner',
          officeName: `Other ${suffix}`,
          cnpj: '44556677000188',
        })
        .expect(201);
      const otherCookies = parseCookies(other);

      await request(app.getHttpServer())
        .get(`/api/batches/${batchId}`)
        .set('Cookie', cookieHeader(otherCookies))
        .expect(404);

      await admin.tenantUser.deleteMany({
        where: { tenantId: other.body.tenant.id },
      });
      await admin.subscription.deleteMany({
        where: { tenantId: other.body.tenant.id },
      });
      await admin.tenant.deleteMany({ where: { id: other.body.tenant.id } });
    });
  });

  describe('#20 Prioridades / semáforo (#37)', () => {
    it('alias /api/pareto/* continua respondendo durante a transição', async () => {
      const summary = await request(app.getHttpServer())
        .get('/api/pareto/summary')
        .query({ competence: '2026-01' })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);
      expect(summary.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
    });

    it('summary e findings com meta CRC e ordenação por riskBrl DESC', async () => {
      const summary = await request(app.getHttpServer())
        .get('/api/prioridades/summary')
        .query({ competence: '2026-01' })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);

      expect(summary.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
      expect(summary.body.meta.fiscalRuleVersionId).toBeTruthy();
      expect(summary.body.meta.rtcRegularVersion).toBeTruthy();
      expect(summary.body.meta.cclasstribDate).toBeTruthy();
      expect(summary.body.meta.siscomexNcmDate).toBeTruthy();
      expect(Number(summary.body.totalRiskBrl)).toBeGreaterThan(0);

      const clientRow = summary.body.top80PercentClients.find(
        (c: { clientId: string }) => c.clientId === assignedClientId,
      );
      expect(clientRow).toBeTruthy();
      expect(['RED', 'AMBER', 'GREEN']).toContain(clientRow.semaphore);
      // Divergência HIGH → RED
      expect(clientRow.semaphore).toBe('RED');

      const findings = await request(app.getHttpServer())
        .get('/api/prioridades/findings')
        .query({ competence: '2026-01', page: 1, pageSize: 20 })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);

      expect(findings.body.meta.disclaimer).toBe(CRC_DISCLAIMER);
      expect(findings.body.data.length).toBeGreaterThan(0);
      const risks = findings.body.data.map((f: { riskBrl: string }) =>
        Number(f.riskBrl),
      );
      const sorted = [...risks].sort((a, b) => b - a);
      expect(risks).toEqual(sorted);
      expect(findings.body.data[0].legalBasisRef).toBeTruthy();
      expect(findings.body.data[0].fiscalRuleVersionId).toBeTruthy();
      expect(findings.body.data[0].detailsJson).toBeTruthy();
    });

    it('exclui RESOLVED/IGNORED do risco ativo e respeita carteira', async () => {
      const list = await request(app.getHttpServer())
        .get('/api/prioridades/findings')
        .query({ competence: '2026-01', pageSize: 100 })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);

      const findingId = list.body.data[0].id as string;
      await request(app.getHttpServer())
        .patch(`/api/prioridades/findings/${findingId}/status`)
        .set('Cookie', cookieHeader(ownerCookies))
        .send({ status: 'RESOLVED' })
        .expect(200);

      const after = await request(app.getHttpServer())
        .get('/api/prioridades/findings')
        .query({ competence: '2026-01', pageSize: 100 })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);
      expect(
        after.body.data.every(
          (f: { id: string; status: string }) => f.id !== findingId,
        ),
      ).toBe(true);

      const denied = await request(app.getHttpServer())
        .get('/api/prioridades/summary')
        .query({ competence: '2026-01', clientId: otherClientId })
        .set('Cookie', cookieHeader(analystCookies))
        .expect(403);
      expect(denied.body.code).toBe('CLIENT_NOT_ASSIGNED');

      await request(app.getHttpServer())
        .get('/api/prioridades/summary')
        .query({ competence: '2026-01', clientId: assignedClientId })
        .set('Cookie', cookieHeader(analystCookies))
        .expect(200);
    });

    it('VIEWER não altera status; isolamento multi-tenant', async () => {
      expect(viewerEmail).toBeTruthy();
      const login = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: viewerEmail, password })
        .expect(201);
      const viewerCookies = parseCookies(login);

      const list = await request(app.getHttpServer())
        .get('/api/prioridades/findings')
        .query({ competence: '2026-01' })
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);
      if (list.body.data[0]) {
        await request(app.getHttpServer())
          .patch(`/api/prioridades/findings/${list.body.data[0].id}/status`)
          .set('Cookie', cookieHeader(viewerCookies))
          .send({ status: 'IGNORED' })
          .expect(403);
      }
    });
  });
});
