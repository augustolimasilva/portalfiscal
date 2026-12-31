import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  currentMonthWindowUtc,
  ErrorCodes,
} from '@saas-fiscal/shared';
import type {
  AcceptInviteRequest,
  LoginTenantRequest,
  RegisterTenantRequest,
  Verify2faRequest,
} from '@saas-fiscal/shared';
import type { Response } from 'express';

import {
  resolveTenantAccess,
} from '../../common/access/tenant-access.policy';
import {
  clearTenantAuthCookies,
  setTenantAuthCookies,
} from '../../common/auth/auth-cookies';
import type { TenantAuthContext, TenantRole } from '../../common/auth/auth.types';
import { ChallengeJtiStore } from '../../common/auth/challenge-jti.store';
import { PasswordService } from '../../common/auth/password.service';
import { TokenService } from '../../common/auth/token.service';
import { TotpService } from '../../common/auth/totp.service';
import { ApiException } from '../../common/errors/api.exception';
import { slugify } from '../../common/http/request-meta';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { PlanLimitsService } from '../billing/plan-limits.service';

const STARTER_PLAN_UNAVAILABLE_MESSAGE =
  'Não foi possível concluir o cadastro do escritório agora. Tente novamente em alguns minutos ou fale com o suporte.';

type AuthLookupRow = {
  id: string;
  tenant_id: string;
  password_hash: string | null;
  role: string;
  status: string;
};

type RefreshLookupRow = {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  status: string;
};

type InviteLookupRow = {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  invite_expires_at: Date | null;
  status: string;
};

@Injectable()
export class TenantAuthService {
  private readonly logger = new Logger(TenantAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformPrisma: PlatformPrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly totp: TotpService,
    private readonly auditLog: AuditLogService,
    private readonly challengeJtiStore: ChallengeJtiStore,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async register(
    input: RegisterTenantRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    const email = input.email.trim().toLowerCase();
    const existing = await this.prisma.$queryRaw<AuthLookupRow[]>`
      SELECT * FROM auth_lookup_tenant_user_by_email(${email})
    `;
    if (existing.length > 0) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Já existe um usuário com este e-mail',
        HttpStatus.CONFLICT,
      );
    }

    const plan = await this.platformPrisma.plan.findFirst({
      where: { code: 'starter', active: true },
    });
    if (!plan) {
      this.logger.error(
        'Plano starter ativo ausente no catálogo; cadastro de escritório recusado',
      );
      throw new ApiException(
        ErrorCodes.INTERNAL_ERROR,
        STARTER_PLAN_UNAVAILABLE_MESSAGE,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const baseSlug = slugify(input.officeName) || 'escritorio';
    let slug = baseSlug;
    let attempt = 0;
    while (await this.platformPrisma.tenant.findUnique({ where: { slug } })) {
      attempt += 1;
      slug = `${baseSlug}-${attempt}`;
    }

    const passwordHash = await this.passwords.hash(input.password);
    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

    const created = await this.platformPrisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          cnpj: input.cnpj,
          name: input.officeName,
          slug,
          planId: plan.id,
          status: 'TRIAL',
          trialEndsAt,
        },
      });

      const user = await tx.tenantUser.create({
        data: {
          tenantId: tenant.id,
          email,
          name: input.ownerName,
          crcNumber: input.crcNumber,
          passwordHash,
          role: 'TENANT_OWNER',
          emailVerifiedAt: new Date(),
          active: true,
        },
      });

      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: 'TRIAL',
        },
      });

      return { tenant, user, plan };
    });

    const session = await this.issueTenantSession({
      userId: created.user.id,
      tenantId: created.tenant.id,
      role: 'TENANT_OWNER',
      email,
      res,
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: created.user.id,
      tenantId: created.tenant.id,
      action: 'TENANT_REGISTERED',
      targetType: 'tenant',
      targetId: created.tenant.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      usePlatformClient: true,
    });

    return {
      user: {
        id: created.user.id,
        name: created.user.name,
        email: created.user.email,
        role: created.user.role,
      },
      tenant: {
        id: created.tenant.id,
        name: created.tenant.name,
        slug: created.tenant.slug,
        status: created.tenant.status,
      },
      accessTokenExpiresIn: 15 * 60,
      ...session.public,
    };
  }

  async login(
    input: LoginTenantRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    const email = input.email.trim().toLowerCase();
    const rows = await this.prisma.$queryRaw<AuthLookupRow[]>`
      SELECT * FROM auth_lookup_tenant_user_by_email(${email})
    `;

    const fail = async (tenantId?: string) => {
      await this.auditLog.append({
        actorType: 'TENANT_USER',
        actorId: email,
        tenantId: tenantId ?? null,
        action: 'LOGIN_FAILURE',
        payloadJson: { email },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        usePlatformClient: true,
      });
      throw ApiException.unauthorized(
        'Credenciais inválidas',
        ErrorCodes.AUTH_INVALID_CREDENTIALS,
      );
    };

    const activeRows = rows.filter((row) => row.status === 'ACTIVE');
    if (activeRows.length === 0) {
      await fail();
      return;
    }

    // Verifica a senha contra TODAS as linhas ativas antes de expor lista de tenants.
    const passwordMatches: AuthLookupRow[] = [];
    for (const row of activeRows) {
      if (!row.password_hash) {
        continue;
      }
      const matches = await this.passwords.verify(
        row.password_hash,
        input.password,
      );
      if (matches) {
        passwordMatches.push(row);
      }
    }

    if (passwordMatches.length === 0) {
      await fail();
      return;
    }

    let selected: AuthLookupRow | undefined;
    if (passwordMatches.length === 1) {
      selected = passwordMatches[0];
    } else if (!input.tenantSlug) {
      throw new ApiException(
        ErrorCodes.AUTH_TENANT_SELECTION_REQUIRED,
        'Selecione o escritório para continuar',
        HttpStatus.CONFLICT,
        {
          tenants: await this.resolveTenantOptions(passwordMatches),
        },
      );
    } else {
      selected = await this.matchBySlug(passwordMatches, input.tenantSlug);
      if (!selected) {
        await fail();
        return;
      }
    }

    if (!selected) {
      await fail();
      return;
    }

    const selectedRow = selected;
    const profile = await this.prisma.withTenant(
      selectedRow.tenant_id,
      async (tx) => {
        return tx.tenantUser.findUnique({
          where: { id: selectedRow.id },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            totpEnabled: true,
            totpSecretEnc: true,
          },
        });
      },
    );

    if (!profile) {
      await fail(selectedRow.tenant_id);
      return;
    }

    await this.assertTenantAllowsAuth(
      selectedRow.tenant_id,
      profile.role as TenantRole,
    );

    if (profile.totpEnabled) {
      const challengeToken = this.tokens.signChallenge({
        typ: 'tenant_2fa_challenge',
        sub: profile.id,
        email: profile.email,
        tenantId: selectedRow.tenant_id,
        role: profile.role,
      });
      return { requires2fa: true as const, challengeToken };
    }

    await this.issueTenantSession({
      userId: profile.id,
      tenantId: selectedRow.tenant_id,
      role: profile.role,
      email: profile.email,
      res,
    });

    await this.prisma.withTenant(selectedRow.tenant_id, async (tx) => {
      await tx.tenantUser.update({
        where: { id: profile.id },
        data: { lastLoginAt: new Date() },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: profile.id,
      tenantId: selectedRow.tenant_id,
      action: 'LOGIN_SUCCESS',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { requires2fa: false as const };
  }

  async verify2fa(
    input: Verify2faRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    const challenge = this.tokens.verifyChallenge(
      input.challengeToken,
      'tenant_2fa_challenge',
    );
    if (!challenge.tenantId || !challenge.role) {
      throw ApiException.unauthorized('Challenge token inválido');
    }

    await this.assertTenantAllowsAuth(
      challenge.tenantId,
      challenge.role as TenantRole,
    );

    const profile = await this.prisma.withTenant(
      challenge.tenantId,
      async (tx) => {
        return tx.tenantUser.findUnique({
          where: { id: challenge.sub },
          select: {
            id: true,
            email: true,
            role: true,
            totpEnabled: true,
            totpSecretEnc: true,
            active: true,
          },
        });
      },
    );

    if (!profile?.active || !profile.totpEnabled || !profile.totpSecretEnc) {
      throw new ApiException(
        ErrorCodes.AUTH_TOTP_NOT_SETUP,
        '2FA não configurado para este usuário',
        HttpStatus.BAD_REQUEST,
      );
    }

    const secret = this.totp.decryptSecret(profile.totpSecretEnc);
    if (!this.totp.verify(secret, input.code)) {
      await this.auditLog.append({
        actorType: 'TENANT_USER',
        actorId: profile.id,
        tenantId: challenge.tenantId,
        action: 'LOGIN_FAILURE',
        payloadJson: { reason: 'invalid_totp' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ApiException(
        ErrorCodes.AUTH_TOTP_INVALID,
        'Código 2FA inválido',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const consumed = await this.challengeJtiStore.consume(challenge.jti);
    if (!consumed) {
      throw new ApiException(
        ErrorCodes.AUTH_CHALLENGE_REUSED,
        'Challenge 2FA inválido ou já utilizado',
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.issueTenantSession({
      userId: profile.id,
      tenantId: challenge.tenantId,
      role: profile.role,
      email: profile.email,
      res,
    });

    await this.prisma.withTenant(challenge.tenantId, async (tx) => {
      await tx.tenantUser.update({
        where: { id: profile.id },
        data: { lastLoginAt: new Date() },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: profile.id,
      tenantId: challenge.tenantId,
      action: 'LOGIN_SUCCESS',
      payloadJson: { via: '2fa' },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }

  async refresh(
    refreshToken: string | undefined,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    if (!refreshToken) {
      throw ApiException.unauthorized('Refresh token ausente');
    }

    const hash = this.tokens.hashToken(refreshToken);
    const rows = await this.prisma.$queryRaw<RefreshLookupRow[]>`
      SELECT * FROM auth_lookup_tenant_user_by_refresh_token_hash(${hash})
    `;

    if (rows.length === 1 && rows[0] && rows[0].status === 'ACTIVE') {
      const row = rows[0];
      try {
        const claims = this.tokens.verifyTenantRefresh(refreshToken);
        await this.assertTenantAllowsAuth(
          row.tenant_id,
          row.role as TenantRole,
        );
        const issued = await this.issueTenantSession({
          userId: row.id,
          tenantId: row.tenant_id,
          role: row.role as TenantRole,
          email: row.email,
          res,
          familyId: claims.familyId,
        });
        return { rotated: true, familyId: issued.familyId };
      } catch (error) {
        clearTenantAuthCookies(res);
        if (
          error instanceof ApiException &&
          error.code === ErrorCodes.TENANT_ACCESS_DENIED
        ) {
          throw error;
        }
        throw new ApiException(
          ErrorCodes.AUTH_REFRESH_INVALID,
          'Refresh token inválido ou expirado',
          HttpStatus.UNAUTHORIZED,
        );
      }
    }

    // Reuso: JWT válido, mas hash já rotacionado/revogado
    const reused = this.tokens.tryVerifyTenantRefresh(refreshToken);
    if (reused) {
      await this.prisma.withTenant(reused.tenantId, async (tx) => {
        await tx.tenantUser.update({
          where: { id: reused.sub },
          data: { refreshTokenHash: null },
        });
      });

      clearTenantAuthCookies(res);

      await this.auditLog.append({
        actorType: 'TENANT_USER',
        actorId: reused.sub,
        tenantId: reused.tenantId,
        action: 'REFRESH_REUSE_DETECTED',
        payloadJson: { familyId: reused.familyId },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      throw new ApiException(
        ErrorCodes.AUTH_REFRESH_REUSE_DETECTED,
        'Reuso de refresh token detectado; sessão revogada',
        HttpStatus.UNAUTHORIZED,
      );
    }

    clearTenantAuthCookies(res);
    throw new ApiException(
      ErrorCodes.AUTH_REFRESH_INVALID,
      'Refresh token inválido ou expirado',
      HttpStatus.UNAUTHORIZED,
    );
  }

  async logout(user: TenantAuthContext, res: Response): Promise<{ ok: true }> {
    if (!user.impersonationId) {
      await this.prisma.withTenant(user.tenantId, async (tx) => {
        await tx.tenantUser.update({
          where: { id: user.userId },
          data: { refreshTokenHash: null },
        });
      });
    }
    clearTenantAuthCookies(res);
    return { ok: true };
  }

  async me(user: TenantAuthContext) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        include: { plan: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      let profile;
      if (user.impersonationId) {
        profile = {
          id: user.userId,
          name: user.platformUserName ?? 'Suporte',
          email: user.email,
          role: 'TENANT_OWNER' as const,
          crcNumber: undefined as string | undefined,
          totpEnabled: true,
        };
      } else {
        const dbUser = await tx.tenantUser.findUnique({
          where: { id: user.userId },
        });
        if (!dbUser) {
          throw ApiException.unauthorized();
        }
        profile = {
          id: dbUser.id,
          name: dbUser.name,
          email: dbUser.email,
          role: dbUser.role,
          crcNumber: dbUser.crcNumber ?? undefined,
          totpEnabled: dbUser.totpEnabled,
        };
      }

      const latestSub = await tx.subscription.findFirst({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'desc' },
        select: { currentPeriodEnd: true },
      });
      const accessLevel = resolveTenantAccess({
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt,
        canceledPeriodEnd: latestSub?.currentPeriodEnd ?? null,
      });

      const limits = await this.planLimits.resolveEffectiveLimits(
        tx,
        user.tenantId,
      );
      const { startUtc, endUtc } = currentMonthWindowUtc();
      const [clientsUsed, xmlsMonthUsed, aiCreditsUsed] = await Promise.all([
        tx.client.count({ where: { tenantId: user.tenantId, active: true } }),
        tx.xmlBatch.aggregate({
          where: {
            tenantId: user.tenantId,
            createdAt: { gte: startUtc, lt: endUtc },
          },
          _sum: { totalFiles: true },
        }),
        tx.aiUsageLog.aggregate({
          where: {
            tenantId: user.tenantId,
            createdAt: { gte: startUtc, lt: endUtc },
          },
          _sum: { credits: true },
        }),
      ]);

      return {
        user: profile,
        tenant: {
          id: tenant.id,
          name: tenant.name,
          cnpj: tenant.cnpj,
          status: tenant.status,
          openQueueEnabled: tenant.openQueueEnabled,
          planCode: tenant.plan.code,
          accessLevel,
        },
        quotas: {
          clientsUsed,
          clientsMax: limits.maxClients,
          xmlsMonthUsed: xmlsMonthUsed._sum.totalFiles ?? 0,
          xmlsMonthMax: limits.maxXmlsMonth,
          aiCreditsUsed: aiCreditsUsed._sum.credits ?? 0,
          aiCreditsMax: limits.maxAiCredits,
          overridden: limits.overridden,
        },
        impersonation: user.impersonationId
          ? {
              id: user.impersonationId,
              platformUserName: user.platformUserName ?? 'Suporte',
              mode: user.impersonationMode ?? 'READ_ONLY',
              expiresAt: user.impersonationExpiresAt ?? new Date().toISOString(),
              reason: user.impersonationReason ?? '',
            }
          : undefined,
      };
    });
  }

  async acceptInvite(
    input: AcceptInviteRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    const hash = this.tokens.hashToken(input.token);
    const rows = await this.prisma.$queryRaw<InviteLookupRow[]>`
      SELECT * FROM auth_lookup_tenant_user_by_invite_token_hash(${hash})
    `;

    const row = rows[0];
    if (!row) {
      throw new ApiException(
        ErrorCodes.AUTH_INVITE_INVALID,
        'Convite inválido ou já utilizado',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      !row.invite_expires_at ||
      row.invite_expires_at.getTime() < Date.now()
    ) {
      throw new ApiException(
        ErrorCodes.AUTH_INVITE_EXPIRED,
        'Convite expirado',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Aceite de convite em tenant BLOCKED continua bloqueado para todos.
    await this.assertTenantAllowsAuth(row.tenant_id, null);

    const passwordHash = await this.passwords.hash(input.password);

    const user = await this.prisma.withTenant(row.tenant_id, async (tx) => {
      return tx.tenantUser.update({
        where: { id: row.id },
        data: {
          passwordHash,
          name: input.name ?? undefined,
          inviteTokenHash: null,
          inviteExpiresAt: null,
          emailVerifiedAt: new Date(),
          active: true,
        },
      });
    });

    await this.issueTenantSession({
      userId: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
      res,
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.id,
      tenantId: user.tenantId,
      action: 'INVITE_ACCEPTED',
      targetType: 'tenant_user',
      targetId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { ok: true };
  }

  private async issueTenantSession(input: {
    userId: string;
    tenantId: string;
    role: TenantRole;
    email: string;
    res: Response;
    familyId?: string;
    impersonationId?: string;
  }) {
    const accessToken = this.tokens.signTenantAccess({
      sub: input.userId,
      tenantId: input.tenantId,
      role: input.role,
      email: input.email,
      impersonationId: input.impersonationId,
    });
    const refresh = this.tokens.signTenantRefresh({
      sub: input.userId,
      tenantId: input.tenantId,
      familyId: input.familyId,
    });

    await this.prisma.withTenant(input.tenantId, async (tx) => {
      await tx.tenantUser.update({
        where: { id: input.userId },
        data: { refreshTokenHash: refresh.hash },
      });
    });

    setTenantAuthCookies(input.res, {
      accessToken,
      refreshToken: refresh.token,
    });

    return {
      familyId: refresh.familyId,
      public: {},
    };
  }

  /**
   * @param role papel do usuário; `null` bloqueia qualquer papel em BLOCKED
   *   (ex.: aceite de convite).
   */
  private async assertTenantAllowsAuth(
    tenantId: string,
    role: TenantRole | null,
  ): Promise<void> {
    const snapshot = await this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true, trialEndsAt: true },
      });
      if (!tenant) return null;
      const latestSub = await tx.subscription.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { currentPeriodEnd: true },
      });
      return {
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt,
        canceledPeriodEnd: latestSub?.currentPeriodEnd ?? null,
      };
    });

    if (!snapshot) {
      throw new ApiException(
        ErrorCodes.TENANT_ACCESS_DENIED,
        'Este escritório está suspenso ou cancelado',
        HttpStatus.FORBIDDEN,
      );
    }

    const level = resolveTenantAccess(snapshot);
    if (level === 'BLOCKED' && role !== 'TENANT_OWNER') {
      throw new ApiException(
        ErrorCodes.TENANT_ACCESS_DENIED,
        'Este escritório está suspenso ou cancelado',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private async resolveTenantOptions(rows: AuthLookupRow[]) {
    const options: Array<{ tenantId: string; slug: string; name: string }> = [];
    for (const row of rows) {
      const tenant = await this.prisma.withTenant(row.tenant_id, async (tx) => {
        return tx.tenant.findUnique({
          where: { id: row.tenant_id },
          select: { id: true, slug: true, name: true },
        });
      });
      if (tenant) {
        options.push({
          tenantId: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
        });
      }
    }
    return options;
  }

  private async matchBySlug(
    rows: AuthLookupRow[],
    slug: string,
  ): Promise<AuthLookupRow | undefined> {
    for (const row of rows) {
      const tenant = await this.prisma.withTenant(row.tenant_id, async (tx) => {
        return tx.tenant.findUnique({
          where: { id: row.tenant_id },
          select: { slug: true },
        });
      });
      if (tenant?.slug === slug) {
        return row;
      }
    }
    return undefined;
  }
}
