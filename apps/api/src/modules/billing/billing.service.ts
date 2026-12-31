import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  currentMonthWindowUtc,
  ErrorCodes,
  type CheckoutBillingRequest,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  ASAAS_BILLING_ADAPTER,
  type AsaasBillingAdapter,
} from './asaas-billing.adapter';
import { PlanLimitsService } from './plan-limits.service';
import { QuotaService } from './quota.service';

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
    private readonly quotas: QuotaService,
    @Inject(ASAAS_BILLING_ADAPTER)
    private readonly asaas: AsaasBillingAdapter,
  ) {}

  async getBilling(user: TenantAuthContext) {
    // Leituras no banco na transação; HTTP ao Asaas fora (sem segurar a conexão).
    const snapshot = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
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

      const effectiveLimits = await this.planLimits.resolveEffectiveLimits(
        tx,
        user.tenantId,
      );
      const now = new Date();
      const { startUtc, endUtc } = currentMonthWindowUtc(now);
      const [clientsUsed, xmlsMonthUsed, aiCreditsUsed, availablePlans] =
        await Promise.all([
          this.quotas.countActiveClients(tx, user.tenantId),
          this.quotas.countXmlsInCurrentMonth(tx, user.tenantId, now),
          this.quotas.countAiCreditsInCurrentMonth(tx, user.tenantId, now),
          tx.plan.findMany({
            where: { active: true },
            orderBy: { priceCents: 'asc' },
            select: {
              code: true,
              name: true,
              priceCents: true,
              maxClients: true,
              maxXmlsMonth: true,
              maxAiCredits: true,
            },
          }),
        ]);

      const latest = tenant.subscriptions[0] ?? null;
      return {
        plan: {
          code: tenant.plan.code,
          name: tenant.plan.name,
          priceCents: tenant.plan.priceCents,
          maxClients: tenant.plan.maxClients,
          maxXmlsMonth: tenant.plan.maxXmlsMonth,
          maxAiCredits: tenant.plan.maxAiCredits,
        },
        effectiveLimits,
        tenantStatus: tenant.status,
        trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
        subscription: latest
          ? {
              status: latest.status as
                | 'ACTIVE'
                | 'OVERDUE'
                | 'TRIAL'
                | 'CANCELED',
              currentPeriodEnd: latest.currentPeriodEnd?.toISOString() ?? null,
            }
          : null,
        quotas: {
          clientsUsed,
          clientsMax: effectiveLimits.maxClients,
          xmlsMonthUsed,
          xmlsMonthMax: effectiveLimits.maxXmlsMonth,
          aiCreditsUsed,
          aiCreditsMax: effectiveLimits.maxAiCredits,
          window: {
            startUtc: startUtc.toISOString(),
            endUtc: endUtc.toISOString(),
          },
        },
        availablePlans,
        asaasCustomerId: latest?.asaasCustomerId ?? null,
      };
    });

    const invoices =
      snapshot.asaasCustomerId != null
        ? await this.asaas.listInvoices(snapshot.asaasCustomerId)
        : [];

    const { asaasCustomerId: _asaasCustomerId, ...body } = snapshot;
    return { ...body, invoices };
  }

  async checkout(user: TenantAuthContext, input: CheckoutBillingRequest) {
    // 1) Validação + snapshot sob lock curto — sem HTTP.
    const prep = await this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.quotas.lockTenant(tx, user.tenantId);

      const plan = await tx.plan.findFirst({
        where: { code: input.planCode, active: true },
      });
      if (!plan) {
        throw new ApiException(
          ErrorCodes.VALIDATION_FAILED,
          'Plano inexistente ou inativo',
          HttpStatus.BAD_REQUEST,
        );
      }

      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        include: {
          users: {
            where: { id: user.userId },
            select: { email: true },
            take: 1,
          },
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

      const latest = tenant.subscriptions[0] ?? null;
      const email =
        tenant.users[0]?.email ??
        user.email ??
        `owner+${tenant.id.slice(0, 8)}@example.invalid`;

      // Assinatura ACTIVE do mesmo plano → 409 (CA-69.48)
      if (
        latest &&
        latest.status === 'ACTIVE' &&
        latest.planId === plan.id
      ) {
        throw new ApiException(
          ErrorCodes.SUBSCRIPTION_ALREADY_ACTIVE,
          'Assinatura já está ativa para este plano',
          HttpStatus.CONFLICT,
        );
      }

      // PAST_DUE/OVERDUE: atualiza assinatura existente (CA-69.51)
      // ACTIVE outro plano: upgrade/downgrade na mesma assinatura (CA-69.49/50)
      // Sem assinatura ou CANCELED: cria nova (CA-69.4)
      const reuseExisting =
        latest != null &&
        latest.asaasSubId != null &&
        (latest.status === 'ACTIVE' ||
          latest.status === 'OVERDUE' ||
          latest.status === 'TRIAL');

      return {
        planId: plan.id,
        planCode: plan.code,
        priceCents: plan.priceCents,
        tenantId: tenant.id,
        tenantName: tenant.name,
        tenantCnpj: tenant.cnpj,
        email,
        latestId: latest?.id ?? null,
        latestPlanId: latest?.planId ?? null,
        asaasCustomerId: latest?.asaasCustomerId ?? null,
        asaasSubId: reuseExisting ? (latest?.asaasSubId ?? null) : null,
        reuseExisting,
      };
    });

    // 2) HTTP ao Asaas fora da transação — não segura FOR UPDATE / conexão RLS.
    const asaasCustomerId =
      prep.asaasCustomerId ??
      (await this.asaas.ensureCustomer({
        id: prep.tenantId,
        name: prep.tenantName,
        cnpj: prep.tenantCnpj,
        email: prep.email,
      }));

    const result = await this.asaas.createOrUpdateSubscription({
      asaasCustomerId,
      asaasSubId: prep.asaasSubId,
      planCode: prep.planCode,
      priceCents: prep.priceCents,
      billingType: input.billingType,
    });

    // 3) Persistência sob lock; revalida ACTIVE mesmo plano (corrida).
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.quotas.lockTenant(tx, user.tenantId);

      const latest = await tx.subscription.findFirst({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'desc' },
      });

      if (
        latest &&
        latest.status === 'ACTIVE' &&
        latest.planId === prep.planId
      ) {
        throw new ApiException(
          ErrorCodes.SUBSCRIPTION_ALREADY_ACTIVE,
          'Assinatura já está ativa para este plano',
          HttpStatus.CONFLICT,
        );
      }

      const reuseExisting =
        prep.reuseExisting &&
        prep.latestId != null &&
        latest?.id === prep.latestId;

      if (reuseExisting && latest) {
        const isSamePlan = latest.planId === prep.planId;
        await tx.subscription.update({
          where: { id: latest.id },
          data: {
            asaasCustomerId,
            asaasSubId: result.asaasSubId,
            ...(isSamePlan
              ? {}
              : {
                  pendingPlanId: prep.planId,
                  pendingPlanRequestedAt: new Date(),
                }),
          },
        });
      } else {
        await tx.subscription.create({
          data: {
            tenantId: prep.tenantId,
            planId: prep.planId,
            asaasCustomerId,
            asaasSubId: result.asaasSubId,
            status: 'TRIAL',
          },
        });
      }
    });

    // Tenant só vira ACTIVE pelo webhook de pagamento.
    return {
      invoiceUrl: result.invoiceUrl,
      asaasSubId: result.asaasSubId,
    };
  }
}
