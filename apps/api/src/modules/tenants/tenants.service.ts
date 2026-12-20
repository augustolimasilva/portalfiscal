import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type {
  InviteTenantUserRequest,
  UpdateTenantSettingsRequest,
} from '@saas-fiscal/shared';
import { randomBytes } from 'node:crypto';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { TokenService } from '../../common/auth/token.service';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly auditLog: AuditLogService,
  ) {}

  async overview(user: TenantAuthContext) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [clientsCount, usersCount, openFindings] = await Promise.all([
        tx.client.count({ where: { tenantId: user.tenantId, active: true } }),
        tx.tenantUser.count({ where: { tenantId: user.tenantId, active: true } }),
        tx.fiscalFinding.count({
          where: {
            tenantId: user.tenantId,
            status: { in: ['OPEN', 'IN_REVIEW', 'MANUAL_REVIEW'] },
          },
        }),
      ]);

      return {
        clientsCount,
        usersCount,
        openFindings,
      };
    });
  }

  async listUsers(user: TenantAuthContext) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const users = await tx.tenantUser.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          active: true,
          emailVerifiedAt: true,
          inviteExpiresAt: true,
          lastLoginAt: true,
          createdAt: true,
        },
      });

      return {
        data: users.map((row) => ({
          ...row,
          invitePending:
            row.emailVerifiedAt == null && row.inviteExpiresAt != null,
        })),
      };
    });
  }

  async inviteUser(
    user: TenantAuthContext,
    input: InviteTenantUserRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const email = input.email.trim().toLowerCase();
    const token = randomBytes(32).toString('base64url');
    const inviteTokenHash = this.tokens.hashToken(token);
    const inviteExpiresAt = new Date(Date.now() + INVITE_TTL_MS);

    const invited = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.tenantUser.findFirst({
        where: { tenantId: user.tenantId, email },
      });
      if (existing) {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'Já existe um usuário com este e-mail neste escritório',
          HttpStatus.CONFLICT,
        );
      }

      return tx.tenantUser.create({
        data: {
          tenantId: user.tenantId,
          email,
          name: input.name,
          role: input.role,
          inviteTokenHash,
          inviteExpiresAt,
          active: true,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          inviteExpiresAt: true,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'INVITE_CREATED',
      targetType: 'tenant_user',
      targetId: invited.id,
      payloadJson: { email, role: input.role },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    // Em produção o token segue só pelo canal de e-mail.
    if (process.env.NODE_ENV === 'production') {
      return { user: invited };
    }
    return { user: invited, inviteToken: token };
  }

  async updateSettings(
    user: TenantAuthContext,
    input: UpdateTenantSettingsRequest,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const updated = await tx.tenant.update({
        where: { id: user.tenantId },
        data: {
          ...(input.openQueueEnabled !== undefined
            ? { openQueueEnabled: input.openQueueEnabled }
            : {}),
          ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
          ...(input.primaryColorHex !== undefined
            ? { primaryColorHex: input.primaryColorHex }
            : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
        },
        select: {
          id: true,
          name: true,
          openQueueEnabled: true,
          logoUrl: true,
          primaryColorHex: true,
        },
      });
      return updated;
    });
  }

  async billing(user: TenantAuthContext) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        include: {
          plan: true,
          subscriptions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      return {
        plan: {
          code: tenant.plan.code,
          name: tenant.plan.name,
          priceCents: tenant.plan.priceCents,
          maxClients: tenant.plan.maxClients,
          maxXmlsMonth: tenant.plan.maxXmlsMonth,
          maxAiCredits: tenant.plan.maxAiCredits,
        },
        subscription: tenant.subscriptions[0] ?? null,
        status: tenant.status,
        // Integração Asaas fica para sprint posterior.
        asaas: { enabled: false },
      };
    });
  }

  async billingCheckout(_user: TenantAuthContext) {
    throw new ApiException(
      ErrorCodes.VALIDATION_FAILED,
      'Checkout Asaas ainda não disponível nesta sprint',
      HttpStatus.NOT_IMPLEMENTED,
    );
  }
}
