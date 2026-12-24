import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { buildAccessKey44 } from '../src/modules/reconciliations/cbs-reconciliation.engine';
import { cookieHeader, parseCookies } from './helpers';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

describe('Sprint 4 — Reconciliações CBS E2E (B1/B2/M1/O2)', () => {
  let app: INestApplication;
  let admin: PrismaClient;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `s4-owner-${suffix}@example.com`;
  const password = 'SenhaForte10!';

  let tenantId = '';
  let ownerCookies: Record<string, string> = {};
  let clientId = '';
  let clientCnpj = '11222333000181';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.RTC_ENGINE_MODE = 'mock';
    process.env.AI_GATEWAY_MODE = 'mock';
    process.env.STORAGE_MODE = 'local';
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
    await admin.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    const register = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: ownerEmail,
        password,
        ownerName: 'Owner S4',
        officeName: `Escritorio S4 ${suffix}`,
        cnpj: '44556677000188',
      })
      .expect(201);
    ownerCookies = parseCookies(register);
    tenantId = register.body.tenant.id as string;

    const client = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: clientCnpj,
        razaoSocial: 'Cliente Apuração S4',
        taxRegime: 'LUCRO_PRESUMIDO',
      })
      .expect(201);
    clientId = client.body.id as string;
  }, 120_000);

  afterAll(async () => {
    if (tenantId) {
      await admin.reconciliationRun.deleteMany({ where: { tenantId } });
      await admin.report.deleteMany({ where: { tenantId } });
      await admin.captureJob.deleteMany({ where: { tenantId } });
      await admin.integrationCredential.deleteMany({ where: { tenantId } });
      await admin.auditLog.deleteMany({ where: { tenantId } });
      await admin.clientAssignment.deleteMany({ where: { tenantId } });
      await admin.client.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    await admin.$disconnect();
    await app.close();
  });

  it('B1: cbs.apurado inválido retorna 4xx e não persiste batimento', async () => {
    const before = await admin.reconciliationRun.count({ where: { tenantId } });
    const res = await request(app.getHttpServer())
      .post('/api/reconciliations/cbs')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        clientId,
        competence: '2026-12',
        payload: {
          ni: clientCnpj.slice(0, 8),
          pa: '12/2026',
          debitos: [{ chave: 'chave-abc', cbs: { apurado: 'abc' } }],
        },
      });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.body.code).toBeTruthy();
    const after = await admin.reconciliationRun.count({ where: { tenantId } });
    expect(after).toBe(before);
  });

  it('B2: apurado negativo retorna 4xx e não persiste', async () => {
    const before = await admin.reconciliationRun.count({ where: { tenantId } });
    const res = await request(app.getHttpServer())
      .post('/api/reconciliations/cbs')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        clientId,
        competence: '2026-12',
        payload: {
          ni: clientCnpj.slice(0, 8),
          pa: '12/2026',
          debitos: [
            { chave: 'ausente-1', cbs: { apurado: '-10.00' } },
            { chave: 'ausente-2', cbs: { apurado: '25.00' } },
          ],
        },
      });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const after = await admin.reconciliationRun.count({ where: { tenantId } });
    expect(after).toBe(before);
  });

  it('M1: debitos+creditos juntos retorna 4xx sem gravar', async () => {
    const before = await admin.reconciliationRun.count({ where: { tenantId } });
    const res = await request(app.getHttpServer())
      .post('/api/reconciliations/cbs')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        clientId,
        competence: '2026-12',
        payload: {
          ni: clientCnpj.slice(0, 8),
          pa: '12/2026',
          debitos: [{ chave: 'd1', cbs: { apurado: '10.00' } }],
          creditos: [{ chave: 'c1', cbs: { apurado: '5.00' } }],
        },
      });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    const after = await admin.reconciliationRun.count({ where: { tenantId } });
    expect(after).toBe(before);
  });

  it('cria batimento válido e report inicia como QUEUED', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/reconciliations/cbs')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        clientId,
        competence: '2026-12',
        payload: {
          ni: clientCnpj.slice(0, 8),
          pa: '12/2026',
          debitos: [
            {
              chave: buildAccessKey44(clientCnpj, '000000001'),
              cbs: { apurado: '10.00' },
            },
            {
              chave: buildAccessKey44(clientCnpj, '000000002'),
              cbs: { apurado: '5.00' },
            },
          ],
        },
      })
      .expect(201);

    expect(created.body.totalRiskBrl).toBe('15.00');
    expect(created.body.missingInSystemCount).toBe(2);

    const report = await request(app.getHttpServer())
      .post('/api/reports/generate')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        clientId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        reconciliationId: created.body.id,
      })
      .expect(202);

    const row = await admin.report.findFirst({
      where: { id: report.body.reportId as string, tenantId },
    });
    // O1: create grava QUEUED; o worker pode já ter promovido a GENERATED.
    expect(['QUEUED', 'GENERATED']).toContain(row?.deliveryStatus);
  });
});
