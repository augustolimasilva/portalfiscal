import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@saas-fiscal/database';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { generateSecret, generateSync } from 'otplib';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { ApiExceptionFilter } from '../src/common/errors/api-exception.filter';
import { cookieHeader, mergeCookies, parseCookies } from './helpers';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const platformUrl = process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl || !platformUrl) {
  throw new Error('DATABASE_MIGRATION_URL e DATABASE_PLATFORM_URL são obrigatórios');
}

describe('Sprint 1 security E2E', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let crypto: CryptoService;

  const suffix = randomUUID().slice(0, 8);
  const ownerEmail = `owner-${suffix}@example.com`;
  const analystEmail = `analyst-${suffix}@example.com`;
  const platformEmail = `support-${suffix}@fiscospulse.internal`;
  const salesEmail = `sales-${suffix}@fiscospulse.internal`;
  const password = 'SenhaForte10!';

  let tenantId = '';
  let ownerCookies: Record<string, string> = {};
  let analystCookies: Record<string, string> = {};
  let platformCookies: Record<string, string> = {};
  let assignedClientId = '';
  let otherClientId = '';
  let platformUserId = '';
  let totpSecret = '';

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
    process.env.TOTP_ISSUER = process.env.TOTP_ISSUER ?? 'FiscoPulse';

    admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
    await admin.$connect();

    // Cadastro (#69) exige plano `starter` ativo (seed); garante para a suíte.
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

    // Seed platform users (com e sem 2FA)
    totpSecret = generateSecret();
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const support = await admin.platformUser.create({
      data: {
        email: platformEmail,
        name: 'Support Agent',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
        totpSecretEnc: crypto.encrypt(totpSecret),
        totpEnabled: true,
      },
    });
    platformUserId = support.id;

    await admin.platformUser.create({
      data: {
        email: salesEmail,
        name: 'Sales CS',
        passwordHash,
        role: 'PLATFORM_SALES_CS',
        totpSecretEnc: crypto.encrypt(generateSecret()),
        totpEnabled: true,
      },
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await admin.supportImpersonation.deleteMany({ where: { tenantId } });
      await admin.auditLog.deleteMany({ where: { tenantId } });
      await admin.clientAssignment.deleteMany({ where: { tenantId } });
      await admin.client.deleteMany({ where: { tenantId } });
      await admin.tenantUser.deleteMany({ where: { tenantId } });
      await admin.subscription.deleteMany({ where: { tenantId } });
      await admin.tenant.deleteMany({ where: { id: tenantId } });
    }
    await admin.platformUser.deleteMany({
      where: { email: { in: [platformEmail, salesEmail] } },
    });
    await admin.auditLog.deleteMany({
      where: { actorId: { in: [platformUserId, platformEmail, salesEmail] } },
    });
    await app.close();
    await admin.$disconnect();
  });

  it('registra tenant + owner e autentica com cookies HttpOnly', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        officeName: `Escritorio ${suffix}`,
        cnpj: `1${Date.now().toString().slice(-13)}`,
        ownerName: 'Owner Teste',
        email: ownerEmail,
        password,
      })
      .expect(201);

    // Nest default for POST without @HttpCode is 201
    ownerCookies = parseCookies(res);
    expect(ownerCookies.fp_access).toBeTruthy();
    expect(ownerCookies.fp_refresh).toBeTruthy();
    expect(res.body.tenant.id).toBeTruthy();
    tenantId = res.body.tenant.id as string;
  });

  it('owner convida analista e aceita convite 48h', async () => {
    const inviteRes = await request(app.getHttpServer())
      .post('/api/tenants/users/invite')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        email: analystEmail,
        name: 'Analista Teste',
        role: 'FISCAL_ANALYST',
      })
      .expect(201);

    const inviteToken = inviteRes.body.inviteToken as string;
    expect(inviteToken).toBeTruthy();

    const acceptRes = await request(app.getHttpServer())
      .post('/api/auth/invites/accept')
      .send({ token: inviteToken, password })
      .expect(201);

    analystCookies = parseCookies(acceptRes);
    expect(analystCookies.fp_access).toBeTruthy();
  });

  it('owner cria dois clientes e atribui só um ao analista', async () => {
    const c1 = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '11222333000181',
        razaoSocial: 'Cliente Atribuido',
        taxRegime: 'LUCRO_PRESUMIDO',
      })
      .expect(201);
    assignedClientId = c1.body.id as string;

    const c2 = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({
        cnpj: '22333444000162',
        razaoSocial: 'Cliente Fora',
        taxRegime: 'SIMPLES_NACIONAL',
      })
      .expect(201);
    otherClientId = c2.body.id as string;

    const analyst = await admin.tenantUser.findFirst({
      where: { tenantId, email: analystEmail },
    });
    expect(analyst).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/api/clients/${assignedClientId}/assignments`)
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ userId: analyst!.id })
      .expect(201);
  });

  it('FISCAL_ANALYST recebe 403 CLIENT_NOT_ASSIGNED fora da carteira', async () => {
    const denied = await request(app.getHttpServer())
      .get(`/api/clients/${otherClientId}`)
      .set('Cookie', cookieHeader(analystCookies))
      .expect(403);

    expect(denied.body.code).toBe('CLIENT_NOT_ASSIGNED');
    expect(denied.body.correlationId).toBeTruthy();

    await request(app.getHttpServer())
      .get(`/api/clients/${assignedClientId}`)
      .set('Cookie', cookieHeader(analystCookies))
      .expect(200);
  });

  it('openQueueEnabled=true libera CNPJ não atribuído ao analista', async () => {
    await request(app.getHttpServer())
      .patch('/api/tenants/settings')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ openQueueEnabled: true })
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/clients/${otherClientId}`)
      .set('Cookie', cookieHeader(analystCookies))
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/tenants/settings')
      .set('Cookie', cookieHeader(ownerCookies))
      .send({ openQueueEnabled: false })
      .expect(200);
  });

  it('FISCAL_ANALYST recebe 403 em equipe, billing e API keys', async () => {
    const users = await request(app.getHttpServer())
      .get('/api/tenants/users')
      .set('Cookie', cookieHeader(analystCookies))
      .expect(403);
    expect(users.body.code).toBe('AUTH_FORBIDDEN');

    await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(analystCookies))
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/api-keys')
      .set('Cookie', cookieHeader(analystCookies))
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/clients/${assignedClientId}/assignments`)
      .set('Cookie', cookieHeader(analystCookies))
      .send({ userId: randomUUID() })
      .expect(403);
  });

  it('token de tenant falha em /api/admin/* e platform falha em /api/* sem impersonação', async () => {
    const crossAdmin = await request(app.getHttpServer())
      .get('/api/admin/auth/me')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(403);
    expect(crossAdmin.body.code).toBe('AUTH_CROSS_REALM');

    // Login plataforma + 2FA
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: platformEmail, password })
      .expect(201);

    expect(login.body.requires2fa).toBe(true);
    const code = generateSync({ secret: totpSecret });
    const verify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: login.body.challengeToken, code })
      .expect(201);

    platformCookies = parseCookies(verify);
    expect(platformCookies.fp_platform_access).toBeTruthy();

    const crossTenant = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(403);
    expect(crossTenant.body.code).toBe('AUTH_CROSS_REALM');
  });

  it('platform_users sem 2FA verificado falha em /api/admin/*', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: platformEmail, password })
      .expect(201);

    expect(login.body.requires2fa).toBe(true);
    expect(login.body.challengeToken).toBeTruthy();
    expect(parseCookies(login).fp_platform_access).toBeUndefined();

    const challengeAsBearer = await request(app.getHttpServer())
      .get('/api/admin/auth/me')
      .set('Authorization', `Bearer ${login.body.challengeToken as string}`)
      .expect(401);
    expect(challengeAsBearer.body.code).toBe('AUTH_UNAUTHORIZED');

    const unverifiedAccess = jwt.sign(
      {
        typ: 'platform_access',
        sub: platformUserId,
        role: 'PLATFORM_SUPPORT',
        email: platformEmail,
        totpVerified: false,
      },
      process.env.JWT_PLATFORM_ACCESS_SECRET!,
      { expiresIn: '15m' },
    );

    const denied = await request(app.getHttpServer())
      .get('/api/admin/auth/me')
      .set('Cookie', `fp_platform_access=${unverifiedAccess}`)
      .expect(403);
    expect(denied.body.code).toBe('AUTH_TOTP_REQUIRED');
  });

  it('rotação de refresh + reuso revoga a sessão', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password })
      .expect(201);

    let cookies = parseCookies(login);
    const oldRefresh = cookies.fp_refresh!;
    expect(oldRefresh).toBeTruthy();

    const rotated = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', cookieHeader(cookies))
      .expect(201);
    cookies = mergeCookies(cookies, rotated);
    const newRefresh = cookies.fp_refresh!;
    expect(newRefresh).toBeTruthy();
    expect(newRefresh).not.toBe(oldRefresh);

    const reuse = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', `fp_refresh=${oldRefresh}`)
      .expect(401);
    expect(reuse.body.code).toBe('AUTH_REFRESH_REUSE_DETECTED');

    // Novo refresh também deve falhar após revogação da família
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', `fp_refresh=${newRefresh}`)
      .expect(401);

    // Re-login para demais testes
    const again = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password })
      .expect(201);
    ownerCookies = parseCookies(again);
  });

  it('impersonação READ_ONLY permite leitura, bloqueia escrita/billing/secrets e audita início/fim', async () => {
    // ROLE sales não pode impersonar
    const salesLogin = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: salesEmail, password })
      .expect(201);
    const salesUser = await admin.platformUser.findUnique({
      where: { email: salesEmail },
    });
    const salesSecret = crypto.decrypt(salesUser!.totpSecretEnc!);
    const salesCode = generateSync({ secret: salesSecret });
    const salesVerify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: salesLogin.body.challengeToken, code: salesCode })
      .expect(201);
    const salesCookies = parseCookies(salesVerify);

    await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantId}`)
      .set('Cookie', cookieHeader(salesCookies))
      .send({ reason: 'Ticket #999 - tentativa sem permissão' })
      .expect(403);

    // reason curto falha
    await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'curto' })
      .expect(400);

    const started = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #1042 - Erro lote NF-e matriz' })
      .expect(201);

    expect(started.body.mode).toBe('READ_ONLY');
    expect(started.body.id).toBeTruthy();

    // Leitura no tenant alvo
    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(200);
    expect(me.body.impersonation?.id).toBe(started.body.id);
    expect(me.body.tenant.id).toBe(tenantId);

    await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(200);

    // Escrita bloqueada
    const writeBlocked = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        cnpj: '33444555000143',
        razaoSocial: 'Bloqueado',
        taxRegime: 'MEI',
      })
      .expect(403);
    expect(writeBlocked.body.code).toBe('IMPERSONATION_READ_ONLY');

    await request(app.getHttpServer())
      .patch('/api/tenants/settings')
      .set('Cookie', cookieHeader(platformCookies))
      .send({ openQueueEnabled: true })
      .expect(403);

    // Billing e API keys bloqueados
    await request(app.getHttpServer())
      .get('/api/tenants/billing')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/api-keys')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(403);

    const startLogs = await admin.auditLog.findMany({
      where: { action: 'IMPERSONATION_STARTED', targetId: started.body.id },
    });
    expect(startLogs.length).toBeGreaterThanOrEqual(1);

    await request(app.getHttpServer())
      .post('/api/admin/impersonate/end')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(201);

    const endLogs = await admin.auditLog.findMany({
      where: { action: 'IMPERSONATION_ENDED', targetId: started.body.id },
    });
    expect(endLogs.length).toBeGreaterThanOrEqual(1);

    // Após encerrar, platform não acessa tenant
    await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(403);
  });

  it('reuso do challenge de setup 2FA após ativação é recusado', async () => {
    const email = `setup-${suffix}@fiscospulse.internal`;
    const passwordHash = await admin.platformUser
      .findUnique({ where: { email: platformEmail } })
      .then((row) => row!.passwordHash);

    const created = await admin.platformUser.create({
      data: {
        email,
        name: 'Setup Agent',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
      },
    });

    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email, password })
      .expect(201);
    expect(login.body.requires2faSetup).toBe(true);
    const setupChallenge = login.body.challengeToken as string;

    const setup = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa/setup')
      .send({ challengeToken: setupChallenge })
      .expect(201);

    const code = generateSync({ secret: setup.body.secret as string });
    await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: setup.body.challengeToken, code })
      .expect(201);

    const reuse = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa/setup')
      .send({ challengeToken: setupChallenge })
      .expect(409);
    expect(reuse.body.code).toBe('AUTH_TOTP_ALREADY_ENABLED');

    const stillEnabled = await admin.platformUser.findUnique({
      where: { id: created.id },
    });
    expect(stillEnabled?.totpEnabled).toBe(true);

    await admin.platformUser.delete({ where: { id: created.id } });
  });

  it('refresh expirado retorna 401 em ambos os realms e limpa cookies', async () => {
    const owner = await admin.tenantUser.findFirst({
      where: { tenantId, email: ownerEmail },
    });
    expect(owner).toBeTruthy();

    const expiredTenantRefresh = jwt.sign(
      {
        typ: 'tenant_refresh',
        sub: owner!.id,
        tenantId,
        familyId: randomUUID(),
      },
      process.env.JWT_TENANT_REFRESH_SECRET!,
      { expiresIn: -10 },
    );
    await admin.tenantUser.update({
      where: { id: owner!.id },
      data: { refreshTokenHash: sha256(expiredTenantRefresh) },
    });

    const tenantExpired = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', `fp_refresh=${expiredTenantRefresh}`)
      .expect(401);
    expect(tenantExpired.body.code).toBe('AUTH_REFRESH_INVALID');
    expect(tenantExpired.body.correlationId).toBeTruthy();

    const expiredPlatformRefresh = jwt.sign(
      {
        typ: 'platform_refresh',
        sub: platformUserId,
        familyId: randomUUID(),
      },
      process.env.JWT_PLATFORM_REFRESH_SECRET!,
      { expiresIn: -10 },
    );
    await admin.platformUser.update({
      where: { id: platformUserId },
      data: { refreshTokenHash: sha256(expiredPlatformRefresh) },
    });

    const platformExpired = await request(app.getHttpServer())
      .post('/api/admin/auth/refresh')
      .set('Cookie', `fp_platform_refresh=${expiredPlatformRefresh}`)
      .expect(401);
    expect(platformExpired.body.code).toBe('AUTH_REFRESH_INVALID');

    // Reautentica owner e plataforma para não contaminar estado residual
    const ownerLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: ownerEmail, password })
      .expect(201);
    ownerCookies = parseCookies(ownerLogin);
  });

  it('tenant SUSPENDED: OWNER autentica com sessão restrita; demais papéis 403', async () => {
    await admin.tenant.update({
      where: { id: tenantId },
      data: { status: 'SUSPENDED' },
    });

    try {
      const ownerLogin = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: ownerEmail, password })
        .expect(201);
      ownerCookies = parseCookies(ownerLogin);

      const me = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(200);
      expect(me.body.tenant.accessLevel).toBe('BLOCKED');

      await request(app.getHttpServer())
        .get('/api/clients')
        .set('Cookie', cookieHeader(ownerCookies))
        .expect(403);

      const analystDenied = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: analystEmail, password })
        .expect(403);
      expect(analystDenied.body.code).toBe('TENANT_ACCESS_DENIED');
    } finally {
      await admin.tenant.update({
        where: { id: tenantId },
        data: { status: 'TRIAL' },
      });
      const restored = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: ownerEmail, password })
        .expect(201);
      ownerCookies = parseCookies(restored);
    }
  });

  it('impersonação expirada deixa de dar acesso ao tenant', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: platformEmail, password })
      .expect(201);
    const verify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({
        challengeToken: login.body.challengeToken,
        code: generateSync({ secret: totpSecret }),
      })
      .expect(201);
    platformCookies = parseCookies(verify);

    const started = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #2048 - expiração de sessão' })
      .expect(201);

    await admin.supportImpersonation.update({
      where: { id: started.body.id as string },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const expired = await request(app.getHttpServer())
      .get('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .expect(403);
    expect(expired.body.code).toBe('AUTH_CROSS_REALM');
  });

  it('B1: aceita DIAGNOSTIC_RETRY na impersonação e bloqueia escrita genérica', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email: platformEmail, password })
      .expect(201);
    const verify = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({
        challengeToken: login.body.challengeToken,
        code: generateSync({ secret: totpSecret }),
      })
      .expect(201);
    platformCookies = parseCookies(verify);

    const started = await request(app.getHttpServer())
      .post(`/api/admin/impersonate/${tenantId}`)
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        reason: 'Ticket #3001 - reprocessamento diagnóstico de captura',
        mode: 'DIAGNOSTIC_RETRY',
      })
      .expect(201);
    expect(started.body.mode).toBe('DIAGNOSTIC_RETRY');

    const writeBlocked = await request(app.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieHeader(platformCookies))
      .send({
        cnpj: '11222333000181',
        razaoSocial: 'Não deve criar',
      })
      .expect(403);
    expect(writeBlocked.body.code).toBe('IMPERSONATION_READ_ONLY');
  });

  it('B2: login multi-tenant não enumera escritórios sem senha válida', async () => {
    const sharedEmail = `multi-${suffix}@example.com`;
    const sharedPassword = 'SenhaForte10!';
    const otherPassword = 'OutraSenha99!';
    const passwordHash = await argon2.hash(sharedPassword, {
      type: argon2.argon2id,
    });
    const otherHash = await argon2.hash(otherPassword, {
      type: argon2.argon2id,
    });

    const plan = await admin.plan.findFirst({ where: { active: true } });
    expect(plan).toBeTruthy();

    const tenantA = await admin.tenant.create({
      data: {
        cnpj: `2${Date.now().toString().slice(-13)}`,
        name: `Multi A ${suffix}`,
        slug: `multi-a-${suffix}`,
        planId: plan!.id,
        status: 'TRIAL',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    const tenantB = await admin.tenant.create({
      data: {
        cnpj: `3${Date.now().toString().slice(-13)}`,
        name: `Multi B ${suffix}`,
        slug: `multi-b-${suffix}`,
        planId: plan!.id,
        status: 'ACTIVE',
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    await admin.subscription.createMany({
      data: [
        { tenantId: tenantA.id, planId: plan!.id, status: 'TRIAL' },
        { tenantId: tenantB.id, planId: plan!.id, status: 'ACTIVE' },
      ],
    });

    await admin.tenantUser.create({
      data: {
        tenantId: tenantA.id,
        email: sharedEmail,
        name: 'Owner A',
        passwordHash,
        role: 'TENANT_OWNER',
        emailVerifiedAt: new Date(),
        active: true,
      },
    });
    await admin.tenantUser.create({
      data: {
        tenantId: tenantB.id,
        email: sharedEmail,
        name: 'Owner B',
        passwordHash: otherHash,
        role: 'TENANT_OWNER',
        emailVerifiedAt: new Date(),
        active: true,
      },
    });

    const wrong = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: sharedEmail, password: 'senha-errada-xyz' })
      .expect(401);
    expect(wrong.body.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(wrong.body.details?.tenants).toBeUndefined();

    // Senha confere em apenas 1 tenant → autentica direto (sem 409)
    const single = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: sharedEmail, password: sharedPassword })
      .expect(201);
    expect(single.body.requires2fa).toBe(false);
    expect(single.body.code).toBeUndefined();
    const singleCookies = parseCookies(single);
    expect(singleCookies.fp_access).toBeTruthy();
    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', cookieHeader(singleCookies))
      .expect(200);
    expect(me.body.tenant.id).toBe(tenantA.id);

    // Mesma senha nos dois → exige seleção
    await admin.tenantUser.updateMany({
      where: { tenantId: tenantB.id, email: sharedEmail },
      data: { passwordHash },
    });
    const selection = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: sharedEmail, password: sharedPassword })
      .expect(409);
    expect(selection.body.code).toBe('AUTH_TENANT_SELECTION_REQUIRED');
    expect(selection.body.details.tenants).toHaveLength(2);

    await admin.tenantUser.deleteMany({
      where: { email: sharedEmail },
    });
    await admin.subscription.deleteMany({
      where: { tenantId: { in: [tenantA.id, tenantB.id] } },
    });
    await admin.tenant.deleteMany({
      where: { id: { in: [tenantA.id, tenantB.id] } },
    });
  });

  it('B3: reuso do challenge de setup antes de ativar TOTP é recusado', async () => {
    const email = `setup-mid-${suffix}@fiscospulse.internal`;
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const created = await admin.platformUser.create({
      data: {
        email,
        name: 'Setup Mid',
        passwordHash,
        role: 'PLATFORM_SUPPORT',
      },
    });

    const login = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({ email, password })
      .expect(201);
    const setupChallenge = login.body.challengeToken as string;

    await request(app.getHttpServer())
      .post('/api/admin/auth/2fa/setup')
      .send({ challengeToken: setupChallenge })
      .expect(201);

    const reuse = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa/setup')
      .send({ challengeToken: setupChallenge })
      .expect(401);
    expect(reuse.body.code).toBe('AUTH_CHALLENGE_REUSED');

    await admin.platformUser.delete({ where: { id: created.id } });
  });

  it('B4: challenge 2FA expirado/inválido retorna 401 (não 500)', async () => {
    const expiredChallenge = jwt.sign(
      {
        typ: 'platform_2fa_challenge',
        sub: platformUserId,
        totpBinding: 'x',
      },
      process.env.JWT_PLATFORM_ACCESS_SECRET!,
      { expiresIn: -10 },
    );

    const expired = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: expiredChallenge, code: '123456' })
      .expect(401);
    expect(expired.body.code).toBe('AUTH_UNAUTHORIZED');
    expect(expired.body.correlationId).toBeTruthy();

    const invalid = await request(app.getHttpServer())
      .post('/api/admin/auth/2fa')
      .send({ challengeToken: 'token-invalido', code: '123456' })
      .expect(401);
    expect(invalid.body.code).toBe('AUTH_UNAUTHORIZED');
  });

  it('ParseUUIDPipe retorna 400 para :id inválido', async () => {
    const bad = await request(app.getHttpServer())
      .get('/api/clients/not-a-uuid')
      .set('Cookie', cookieHeader(ownerCookies))
      .expect(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');

    const badTenant = await request(app.getHttpServer())
      .post('/api/admin/impersonate/not-a-uuid')
      .set('Cookie', cookieHeader(platformCookies))
      .send({ reason: 'Ticket #4001 - UUID inválido' })
      .expect(400);
    expect(badTenant.body.code).toBe('VALIDATION_FAILED');
  });

  it('CryptoService round-trip de string vazia', () => {
    expect(crypto.decrypt(crypto.encrypt(''))).toBe('');
  });
});
