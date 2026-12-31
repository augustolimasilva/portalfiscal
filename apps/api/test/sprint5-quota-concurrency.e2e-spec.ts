import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Prisma, PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import AdmZip from 'adm-zip';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { configureHttpBodyParsers } from '../src/common/http/configure-http-app';
import { XmlIngestProcessor } from '../src/modules/ingestion/xml-ingest.processor';
import { QuotaService } from '../src/modules/billing/quota.service';
import {
  buildMinimalXml,
  cookieHeader,
  parseCookies,
  waitForBatchStatus,
} from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error(
    'DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios',
  );
}

/**
 * Lacunas de #72 / QA #94–#95: concorrência real de cota no portal,
 * audits/xml sem débito, ZIP + worker com quotaReserved (conta uma vez).
 * Checkout paralelo 409 já coberto em sprint5-billing; batches públicos em
 * sprint5-public-api (QA N1) — não duplicados aqui.
 */
describe('Sprint 5 — concorrência de cota e quotaReserved (#72)', () => {
  let app: NestExpressApplication;
  let admin: PrismaClient;
  let ingest: XmlIngestProcessor;
  let quotas: QuotaService;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `quota-owner-${suffix}@example.com`;
  const password = 'SenhaForte10!';

  let tenantId = '';
  let clientId = '';
  let clientCnpj = '';
  let planStarterId = '';
  let ownerCookies: Record<string, string> = {};
  let apiKeyRaw = '';

  beforeAll(async () => {
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';
    process.env.STORAGE_MODE = 'local';
    process.env.LOCAL_STORAGE_ROOT =
      process.env.LOCAL_STORAGE_ROOT ?? `/tmp/saas-fiscal-quota-${suffix}`;
    process.env.ASAAS_MODE = 'mock';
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
    // db 15 dedicado a este spec (limpeza isolada; evita colisão com db 0 local).
    const redisBase = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    const redisDedicated = new URL(redisBase);
    redisDedicated.pathname = '/15';
    process.env.REDIS_URL = redisDedicated.toString();
    const redisFlush = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
    });
    try {
      await redisFlush.flushdb();
    } finally {
      await redisFlush.quit();
    }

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
    clientCnpj = `1${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14);
    const tenant = await admin.tenant.create({
      data: {
        cnpj: `9${suffix.replace(/\D/g, '').padEnd(13, '0')}`.slice(0, 14),
        name: `Quota Office ${suffix}`,
        slug: `quota-${suffix}`,
        planId: planStarterId,
        status: 'ACTIVE',
        users: {
          create: {
            email: ownerEmail,
            name: 'Quota Owner',
            role: 'TENANT_OWNER',
            passwordHash,
            active: true,
            emailVerifiedAt: new Date(),
          },
        },
        clients: {
          create: {
            cnpj: clientCnpj,
            razaoSocial: `Cliente Quota ${suffix}`,
            taxRegime: 'LUCRO_PRESUMIDO',
            active: true,
          },
        },
      },
      include: { clients: true, users: true },
    });
    tenantId = tenant.id;
    clientId = tenant.clients[0]!.id;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    configureHttpBodyParsers(app);
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    ingest = app.get(XmlIngestProcessor);
    quotas = app.get(QuotaService);

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password });
    expect(login.status).toBe(201);
    ownerCookies = parseCookies(login);

    const key = await request(app.getHttpServer())
      .post('/api/api-keys')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        name: 'quota-key',
        scopes: ['audits:write', 'audits:read', 'classify:write'],
      });
    expect(key.status).toBe(201);
    apiKeyRaw = key.body.apiKey as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await admin?.$disconnect();
    if (process.env.REDIS_URL) {
      const redisFlush = new Redis(process.env.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableReadyCheck: true,
      });
      try {
        await redisFlush.flushdb();
      } finally {
        await redisFlush.quit();
      }
    }
  });

  async function sumXmlQuota(): Promise<number> {
    const agg = await admin.xmlBatch.aggregate({
      where: { tenantId },
      _sum: { totalFiles: true },
    });
    return agg._sum.totalFiles ?? 0;
  }

  /** Evita corrida: workers de um teste anterior ainda escrevendo totalFiles. */
  async function settleAndResetQuota(): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < 60_000) {
      const open = await admin.xmlBatch.count({
        where: {
          tenantId,
          status: { notIn: ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'] },
        },
      });
      if (open === 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    await admin.xmlBatch.updateMany({
      where: { tenantId },
      data: { totalFiles: 0 },
    });
    // Segunda passagem: job que terminou entre o count e o update.
    await new Promise((r) => setTimeout(r, 200));
    await admin.xmlBatch.updateMany({
      where: { tenantId },
      data: { totalFiles: 0 },
    });
    expect(await sumXmlQuota()).toBe(0);
  }

  function accessKey(series: number): string {
    const ak = `35260111222333000181${String(series).padStart(24, '0')}`;
    if (ak.length !== 44) {
      throw new Error(`accessKey inválida (${ak.length}): ${ak}`);
    }
    return ak;
  }

  it('portal: N uploads XML paralelos respeitam maxXmlsMonth (N×202 + rest×402)', async () => {
    const limit = 3;
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxXmlsMonth: limit } },
    });
    await settleAndResetQuota();

    const n = 8;
    const results = await Promise.all(
      Array.from({ length: n }, (_, i) => {
        return request(app.getHttpServer())
          .post('/api/batches/upload')
          .set('Cookie', cookieHeader(ownerCookies))
          .field('clientId', clientId)
          .field('competence', '2026-01')
          .attach(
            'file',
            Buffer.from(buildMinimalXml(accessKey(1_000 + i)), 'utf8'),
            `portal-${i}.xml`,
          );
      }),
    );

    const accepted = results.filter((r) => r.status === 202);
    const denied = results.filter((r) => r.status === 402);
    expect(accepted).toHaveLength(limit);
    expect(denied).toHaveLength(n - limit);
    for (const r of denied) {
      expect(r.body.code).toBe(ErrorCodes.TENANT_QUOTA_EXCEEDED);
    }
    expect(await sumXmlQuota()).toBe(limit);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('POST /api/v1/audits/xml paralelo não debita cota nem cria lote', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxXmlsMonth: 1 } },
    });
    await settleAndResetQuota();
    // Esgota a cota com um lote sintético.
    await admin.xmlBatch.create({
      data: {
        tenantId,
        clientId,
        source: 'UPLOAD_XML',
        status: 'COMPLETED',
        competence: '2026-01',
        totalFiles: 1,
        processedFiles: 1,
        failedFiles: 0,
        r2ArchiveKey: `${tenantId}/synthetic/archive.xml`,
      },
    });
    const beforeBatches = await admin.xmlBatch.count({ where: { tenantId } });
    const beforeQuota = await sumXmlQuota();
    expect(beforeQuota).toBe(1);

    // Garante versão fiscal ativa (mesmo padrão do e2e da API pública).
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
          checksumSha256: `checksum-quota-${suffix}`,
          isActive: true,
          deployedAt: new Date(),
        },
      });
    }

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => {
        return request(app.getHttpServer())
          .post('/api/v1/audits/xml')
          .set('X-API-Key', apiKeyRaw)
          .set('Idempotency-Key', `xml-sync-${suffix}-${i}`)
          .send({
            xmlUtf8: buildMinimalXml(accessKey(2_000 + i), 3),
            clientCnpj,
          });
      }),
    );

    const statuses = results.map((r) => ({
      status: r.status,
      code: r.body?.code,
      message: r.body?.message,
    }));
    expect(statuses.every((s) => s.status === 200), JSON.stringify(statuses)).toBe(
      true,
    );
    for (const r of results) {
      expect(r.body.persisted).toBe(false);
    }
    expect(await admin.xmlBatch.count({ where: { tenantId } })).toBe(
      beforeBatches,
    );
    expect(await sumXmlQuota()).toBe(beforeQuota);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  });

  it('ZIP portal + worker: cota reservada uma vez após extração', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxXmlsMonth: 5 } },
    });
    await settleAndResetQuota();
    const before = await sumXmlQuota();

    const zip = new AdmZip();
    for (let i = 0; i < 2; i += 1) {
      zip.addFile(
        `nota-${i}.xml`,
        Buffer.from(buildMinimalXml(accessKey(3_000 + i)), 'utf8'),
      );
    }

    const upload = await request(app.getHttpServer())
      .post('/api/batches/upload')
      .set('Cookie', cookieHeader(ownerCookies))
      .field('clientId', clientId)
      .field('competence', '2026-01')
      .attach('file', zip.toBuffer(), 'lote.zip');
    expect(upload.status).toBe(202);

    const done = await waitForBatchStatus(
      app,
      ownerCookies,
      upload.body.batchId as string,
    );
    // ZIP com 2 XMLs válidos + RTC mock → COMPLETED (não aceitar FAILED/PARTIAL).
    expect(done.status).toBe('COMPLETED');
    // totalFiles preenchido pelo worker após reserva (não dobrado).
    expect(done.totalFiles).toBe(2);
    expect(await sumXmlQuota()).toBe(before + 2);

    const batch = await admin.xmlBatch.findUnique({
      where: { id: upload.body.batchId as string },
    });
    expect(batch?.source).toBe('UPLOAD_ZIP');

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  }, 90_000);

  it('captura/quotaReserved: xml-ingest não reserva de novo sob Postgres real', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: { maxXmlsMonth: 3 } },
    });
    await settleAndResetQuota();

    const zip = new AdmZip();
    for (let i = 0; i < 2; i += 1) {
      zip.addFile(
        `cap-${i}.xml`,
        Buffer.from(buildMinimalXml(accessKey(4_000 + i)), 'utf8'),
      );
    }
    const archiveKey = `${tenantId}/${clientId}/2026-01/${randomUUID()}/capture.zip`;
    const batchId = randomUUID();

    // Simula capture-sync: já reservou 2 e gravou totalFiles=2.
    await admin.xmlBatch.create({
      data: {
        id: batchId,
        tenantId,
        clientId,
        source: 'SIEG',
        status: 'QUEUED',
        competence: '2026-01',
        totalFiles: 2,
        processedFiles: 0,
        failedFiles: 0,
        r2ArchiveKey: archiveKey,
      },
    });

    const storageRoot =
      process.env.LOCAL_STORAGE_ROOT ?? `/tmp/saas-fiscal-quota-${suffix}`;
    const bucket = process.env.S3_BUCKET_XMLS ?? 'fiscal-xmls';
    const { mkdir, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const full = join(storageRoot, bucket, archiveKey);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, zip.toBuffer());

    const usedBefore = await admin.$transaction(async (tx) => {
      return quotas.countXmlsInCurrentMonth(tx, tenantId);
    });
    expect(usedBefore).toBe(2);

    await ingest.process({
      data: {
        tenantId,
        batchId,
        clientId,
        competence: '2026-01',
        archiveKey,
        container: 'ZIP',
        origin: 'SIEG',
        quotaReserved: true,
      },
    } as never);

    const usedAfter = await admin.$transaction(async (tx) => {
      return quotas.countXmlsInCurrentMonth(tx, tenantId);
    });
    // Sem segunda reserva: continua 2 (não 4 → TENANT_QUOTA_EXCEEDED).
    expect(usedAfter).toBe(2);

    const batch = await admin.xmlBatch.findUnique({ where: { id: batchId } });
    expect(batch?.source).toBe('SIEG');
    // totalFiles permanece 2 (não zerado por TENANT_QUOTA_EXCEEDED da 2ª reserva).
    expect(batch?.totalFiles).toBe(2);
    expect(batch?.errorSummary).not.toBe(ErrorCodes.TENANT_QUOTA_EXCEEDED);

    await admin.tenant.update({
      where: { id: tenantId },
      data: { limitOverridesJson: Prisma.DbNull },
    });
  }, 90_000);
});
