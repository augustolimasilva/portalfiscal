import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import {
  adminPatchTenantPlanRequestSchema,
  currentMonthWindowUtc,
  ErrorCodes,
  type AdminListTenantsQuery,
  type AdminPatchTenantPlanRequest,
} from '@saas-fiscal/shared';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import {
  parseTenantLimitOverrides,
  PlanLimitsService,
} from '../billing/plan-limits.service';
import { QuotaService } from '../billing/quota.service';
import {
  requiresNewCheckout,
  resolveCanceledReactivationStatus,
  resolveSuspendedReactivationStatus,
  resolveTrialEndsAtForCanceledReactivation,
} from './admin-tenant-status';

type TenantWithRelations = {
  id: string;
  name: string;
  cnpj: string;
  slug: string;
  status: string;
  trialEndsAt: Date | null;
  limitOverridesJson: unknown;
  suspendedReason: string | null;
  suspendedAt: Date | null;
  suspendedBy: string | null;
  planId: string;
  plan: {
    code: string;
    name: string;
    priceCents: number;
    maxClients: number;
    maxXmlsMonth: number;
    maxAiCredits: number;
    active: boolean;
  };
  subscriptions: Array<{
    id: string;
    status: string;
    currentPeriodEnd: Date | null;
    asaasSubId: string | null;
    pendingPlanId: string | null;
  }>;
};

@Injectable()
export class AdminTenantsService {
  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    private readonly planLimits: PlanLimitsService,
    private readonly quotas: QuotaService,
  ) {}

  async list(query: AdminListTenantsQuery) {
    const where: Prisma.TenantWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { cnpj: { contains: query.search } },
              { slug: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, tenants] = await Promise.all([
      this.platformPrisma.tenant.count({ where }),
      this.platformPrisma.tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          plan: true,
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      }),
    ]);

    const now = new Date();
    const data = await Promise.all(
      tenants.map((tenant) =>
        this.toTenantItem(this.platformPrisma, tenant, now),
      ),
    );

    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async patchPlan(
    user: PlatformAuthContext,
    tenantId: string,
    body: unknown,
  ) {
    const parsed = adminPatchTenantPlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Dados inválidos para alteração de plano/limites',
        HttpStatus.BAD_REQUEST,
        { issues: parsed.error.issues },
      );
    }
    const input: AdminPatchTenantPlanRequest = parsed.data;

    return this.platformPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM tenants WHERE id = CAST(${tenantId} AS uuid) FOR UPDATE
      `;

      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        include: {
          plan: true,
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const before = {
        planCode: tenant.plan.code,
        planId: tenant.planId,
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
        limits: parseTenantLimitOverrides(tenant.limitOverridesJson),
        suspendedReason: tenant.suspendedReason,
        suspendedAt: tenant.suspendedAt?.toISOString() ?? null,
        pendingPlanId: tenant.subscriptions[0]?.pendingPlanId ?? null,
      };

      const data: Prisma.TenantUpdateInput = {};
      let statusChanged = false;
      let limitsChanged = false;
      let planChanged = false;
      let trialChanged = false;
      let reactivationMeta: {
        subscriptionId: string | null;
        subscriptionStatus: string | null;
        requiresNewCheckout: boolean;
      } | null = null;

      if (input.planCode !== undefined) {
        const plan = await tx.plan.findUnique({
          where: { code: input.planCode },
        });
        if (!plan) {
          throw new ApiException(
            ErrorCodes.VALIDATION_FAILED,
            'Plano informado não existe',
            HttpStatus.BAD_REQUEST,
            { planCode: input.planCode },
          );
        }
        if (!plan.active) {
          throw new ApiException(
            ErrorCodes.VALIDATION_FAILED,
            'Não é possível atribuir plano inativo',
            HttpStatus.BAD_REQUEST,
            { planCode: input.planCode },
          );
        }
        data.plan = { connect: { id: plan.id } };
        planChanged = plan.id !== tenant.planId;
      }

      if (input.limits !== undefined) {
        data.limitOverridesJson =
          input.limits == null ? Prisma.DbNull : input.limits;
        limitsChanged = true;
      }

      const reactivatingCanceled =
        tenant.status === 'CANCELED' &&
        input.status !== undefined &&
        input.status !== 'SUSPENDED';

      if (input.trialEndsAt !== undefined) {
        if (tenant.status === 'TRIAL') {
          data.trialEndsAt = new Date(input.trialEndsAt);
          trialChanged = true;
        } else if (reactivatingCanceled) {
          // Aplicado no cálculo de destino TRIAL abaixo.
        } else {
          throw new ApiException(
            ErrorCodes.VALIDATION_FAILED,
            'trialEndsAt só é aceito para escritórios em TRIAL ou na reativação de CANCELED para TRIAL',
            HttpStatus.BAD_REQUEST,
          );
        }
      }

      if (input.status !== undefined) {
        const transition = this.resolveStatusTransition(
          tenant,
          input.status,
          user.userId,
          input.trialEndsAt !== undefined
            ? new Date(input.trialEndsAt)
            : undefined,
        );
        if (transition.kind === 'noop') {
          // idempotente
        } else if (transition.kind === 'invalid') {
          throw new ApiException(
            ErrorCodes.TENANT_STATUS_TRANSITION_INVALID,
            transition.message,
            HttpStatus.CONFLICT,
          );
        } else {
          Object.assign(data, transition.data);
          statusChanged = true;
          reactivationMeta = transition.reactivationMeta ?? null;
          if (
            transition.data.trialEndsAt !== undefined &&
            reactivatingCanceled
          ) {
            trialChanged = false; // trial faz parte da reativação, não TENANT_TRIAL_EXTENDED
          }
        }
      }

      if (
        !planChanged &&
        !limitsChanged &&
        !trialChanged &&
        !statusChanged &&
        input.status === undefined
      ) {
        // planCode igual ao atual etc. — ainda assim responde 200 com item atual
      }

      if (Object.keys(data).length > 0) {
        await tx.tenant.update({ where: { id: tenant.id }, data });
      }

      const afterTenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenant.id },
        include: {
          plan: true,
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });

      const after = {
        planCode: afterTenant.plan.code,
        planId: afterTenant.planId,
        status: afterTenant.status,
        trialEndsAt: afterTenant.trialEndsAt?.toISOString() ?? null,
        limits: parseTenantLimitOverrides(afterTenant.limitOverridesJson),
        suspendedReason: afterTenant.suspendedReason,
        suspendedAt: afterTenant.suspendedAt?.toISOString() ?? null,
        pendingPlanId: afterTenant.subscriptions[0]?.pendingPlanId ?? null,
      };

      const actions: Array<{ action: string; payload: Record<string, unknown> }> =
        [];

      if (limitsChanged) {
        actions.push({
          action:
            input.limits == null
              ? 'TENANT_LIMITS_OVERRIDE_REMOVED'
              : 'TENANT_LIMITS_OVERRIDDEN',
          payload: {
            before: before.limits,
            after: after.limits,
            reason: input.reason,
          },
        });
      }
      if (planChanged) {
        actions.push({
          action: 'TENANT_PLAN_CHANGED',
          payload: {
            before: { planCode: before.planCode, planId: before.planId },
            after: { planCode: after.planCode, planId: after.planId },
            reason: input.reason,
            hadPendingPlanId: before.pendingPlanId,
          },
        });
      }
      if (trialChanged) {
        actions.push({
          action: 'TENANT_TRIAL_EXTENDED',
          payload: {
            before: before.trialEndsAt,
            after: after.trialEndsAt,
            reason: input.reason,
          },
        });
      }
      if (statusChanged) {
        const wasSuspendedOrCanceled =
          before.status === 'SUSPENDED' || before.status === 'CANCELED';
        const becameSuspended = after.status === 'SUSPENDED';
        if (becameSuspended) {
          actions.push({
            action: 'TENANT_SUSPENDED',
            payload: {
              before: before.status,
              after: after.status,
              reason: input.reason,
              suspendedReason: after.suspendedReason,
            },
          });
        } else if (wasSuspendedOrCanceled) {
          actions.push({
            action: 'TENANT_REACTIVATED',
            payload:
              before.status === 'CANCELED' && reactivationMeta
                ? {
                    before: {
                      status: before.status,
                      trialEndsAt: before.trialEndsAt,
                    },
                    after: {
                      status: after.status,
                      trialEndsAt: after.trialEndsAt,
                    },
                    subscriptionId: reactivationMeta.subscriptionId,
                    subscriptionStatus: reactivationMeta.subscriptionStatus,
                    requiresNewCheckout: reactivationMeta.requiresNewCheckout,
                    reason: input.reason,
                  }
                : {
                    before: before.status,
                    after: after.status,
                    reason: input.reason,
                    suspendedReason: after.suspendedReason,
                  },
          });
        } else {
          actions.push({
            action: 'TENANT_STATUS_CHANGED',
            payload: {
              before: before.status,
              after: after.status,
              reason: input.reason,
            },
          });
        }
      }

      for (const entry of actions) {
        await tx.auditLog.create({
          data: {
            actorType: 'PLATFORM_USER',
            actorId: user.userId,
            tenantId: tenant.id,
            action: entry.action,
            targetType: 'tenant',
            targetId: tenant.id,
            payloadJson: entry.payload as Prisma.InputJsonValue,
          },
        });
      }

      return this.toTenantItem(tx, afterTenant, new Date());
    });
  }

  private resolveStatusTransition(
    tenant: TenantWithRelations,
    requested: 'SUSPENDED' | 'ACTIVE' | 'PAST_DUE' | 'TRIAL',
    platformUserId: string,
    requestedTrialEndsAt?: Date,
  ):
    | { kind: 'noop' }
    | { kind: 'invalid'; message: string }
    | {
        kind: 'apply';
        data: Prisma.TenantUpdateInput;
        reactivationMeta?: {
          subscriptionId: string | null;
          subscriptionStatus: string | null;
          requiresNewCheckout: boolean;
        };
      } {
    const latest = tenant.subscriptions[0] ?? null;

    if (tenant.status === 'SUSPENDED') {
      if (requested === 'SUSPENDED') {
        return { kind: 'noop' };
      }
      const destination = resolveSuspendedReactivationStatus(latest);
      return {
        kind: 'apply',
        data: {
          status: destination,
          suspendedReason: null,
          suspendedAt: null,
          suspendedBy: null,
        },
      };
    }

    if (tenant.status === 'CANCELED') {
      // Suspender CANCELED → 409 (Arquiteto §4).
      if (requested === 'SUSPENDED') {
        return {
          kind: 'invalid',
          message:
            'Não é possível suspender escritório já cancelado; use a reativação',
        };
      }

      const destination = resolveCanceledReactivationStatus(latest);
      if (requestedTrialEndsAt != null && destination !== 'TRIAL') {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'trialEndsAt só é aceito quando a reativação de CANCELED resulta em TRIAL',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (
        requestedTrialEndsAt != null &&
        requestedTrialEndsAt.getTime() <= Date.now()
      ) {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'trialEndsAt na reativação de CANCELED deve ser uma data futura',
          HttpStatus.BAD_REQUEST,
        );
      }

      const data: Prisma.TenantUpdateInput = {
        status: destination,
        suspendedReason: null,
        suspendedAt: null,
        suspendedBy: null,
      };
      if (destination === 'TRIAL') {
        data.trialEndsAt = resolveTrialEndsAtForCanceledReactivation({
          requestedTrialEndsAt: requestedTrialEndsAt ?? null,
          currentTrialEndsAt: tenant.trialEndsAt,
          subscriptionPeriodEnd: latest?.currentPeriodEnd ?? null,
        });
      }

      return {
        kind: 'apply',
        data,
        reactivationMeta: {
          subscriptionId: latest?.id ?? null,
          subscriptionStatus: latest?.status ?? null,
          requiresNewCheckout: requiresNewCheckout(latest),
        },
      };
    }

    if (requested === 'SUSPENDED') {
      if (
        tenant.status !== 'TRIAL' &&
        tenant.status !== 'ACTIVE' &&
        tenant.status !== 'PAST_DUE'
      ) {
        return {
          kind: 'invalid',
          message: 'Transição de status inválida para suspensão',
        };
      }
      return {
        kind: 'apply',
        data: {
          status: 'SUSPENDED',
          suspendedReason: 'MANUAL',
          suspendedAt: new Date(),
          suspendedBy: platformUserId,
        },
      };
    }

    return {
      kind: 'invalid',
      message:
        'O backoffice não força ACTIVE/PAST_DUE/TRIAL diretamente; use suspensão/reativação',
    };
  }

  private async toTenantItem(
    db: Prisma.TransactionClient,
    tenant: TenantWithRelations,
    now: Date,
  ) {
    const effectiveLimits = await this.planLimits.resolveEffectiveLimits(
      db,
      tenant.id,
    );
    const [clientsUsed, xmlsMonthUsed, aiCreditsUsed] = await Promise.all([
      this.quotas.countActiveClients(db, tenant.id),
      this.quotas.countXmlsInCurrentMonth(db, tenant.id, now),
      this.quotas.countAiCreditsInCurrentMonth(db, tenant.id, now),
    ]);

    const latest = tenant.subscriptions[0] ?? null;
    const { competence } = currentMonthWindowUtc(now);

    return {
      id: tenant.id,
      name: tenant.name,
      cnpj: tenant.cnpj,
      slug: tenant.slug,
      status: tenant.status,
      trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
      plan: {
        code: tenant.plan.code,
        name: tenant.plan.name,
        priceCents: tenant.plan.priceCents,
        maxClients: tenant.plan.maxClients,
        maxXmlsMonth: tenant.plan.maxXmlsMonth,
        maxAiCredits: tenant.plan.maxAiCredits,
        active: tenant.plan.active,
      },
      subscription: latest
        ? {
            status: latest.status,
            currentPeriodEnd: latest.currentPeriodEnd?.toISOString() ?? null,
            asaasLinked: Boolean(latest.asaasSubId),
          }
        : null,
      requiresNewCheckout:
        tenant.status !== 'SUSPENDED' && requiresNewCheckout(latest),
      effectiveLimits,
      usage: {
        clients: clientsUsed,
        xmlsMonth: xmlsMonthUsed,
        aiCreditsMonth: aiCreditsUsed,
        competence,
      },
      suspension:
        tenant.status === 'SUSPENDED'
          ? {
              reason: tenant.suspendedReason,
              at: tenant.suspendedAt?.toISOString() ?? null,
            }
          : null,
    };
  }
}
