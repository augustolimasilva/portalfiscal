import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

describe('Sprint 5 — cadastro sem plano starter', () => {
  let app: INestApplication;
  let admin: PrismaClient;

  const suffix = randomUUID().slice(0, 8);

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
  });

  afterAll(async () => {
    await admin.plan.updateMany({
      where: { code: 'starter' },
      data: { active: true },
    });
    await app.close();
    await admin.$disconnect();
  });

  it('migrate deploy deixa o starter disponível sem seed', async () => {
    const starter = await admin.plan.findFirst({
      where: { code: 'starter', active: true },
    });
    expect(starter).toBeTruthy();
  });

  it('register sem starter ativo responde 503 no envelope, sem criar plano', async () => {
    await admin.plan.updateMany({
      where: { code: 'starter' },
      data: { active: false },
    });

    const plansBefore = await admin.plan.count();

    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        officeName: `Escritorio Sem Plano ${suffix}`,
        cnpj: `8${Date.now().toString().slice(-13)}`,
        ownerName: 'Owner Sem Plano',
        email: `sem-plano-${suffix}@example.com`,
        password: 'SenhaForte10!',
      })
      .expect(503);

    expect(res.body.code).toBe(ErrorCodes.INTERNAL_ERROR);
    expect(res.body.message).toBe(
      'Não foi possível concluir o cadastro do escritório agora. Tente novamente em alguns minutos ou fale com o suporte.',
    );
    expect(res.body.correlationId).toBeTruthy();
    expect(String(res.body.message)).not.toMatch(/seed|starter|plano/i);

    const plansAfter = await admin.plan.count();
    expect(plansAfter).toBe(plansBefore);

    await admin.plan.updateMany({
      where: { code: 'starter' },
      data: { active: true },
    });
  });
});
