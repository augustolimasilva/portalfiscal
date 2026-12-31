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
    return this.prisma.withTenant(user.tenantId, async (tx) => {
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
      let invoices: Array<{
        id: string;
        status: string;
        valueCents: number;
        dueDate: string;
        invoiceUrl: string | null;
        nfseUrl: string | null;
      }> = [];
      if (latest?.asaasCustomerId) {
        invoices = await this.asaas.listInvoices(latest.asaasCustomerId);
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
        invoices,
        availablePlans,
      };
    });
  }

  async checkout(user: TenantAuthContext, input: CheckoutBillingRequest) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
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
          plan: true,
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

      const asaasCustomerId =
        latest?.asaasCustomerId ??
        (await this.asaas.ensureCustomer({
          id: tenant.id,
          name: tenant.name,
          cnpj: tenant.cnpj,
          email,
        }));

      const result = await this.asaas.createOrUpdateSubscription({
        asaasCustomerId,
        asaasSubId: reuseExisting ? latest?.asaasSubId : null,
        planCode: plan.code,
        priceCents: plan.priceCents,
        billingType: input.billingType,
      });

      if (reuseExisting && latest) {
        const isSamePlan = latest.planId === plan.id;
        await tx.subscription.update({
          where: { id: latest.id },
          data: {
            asaasCustomerId,
            asaasSubId: result.asaasSubId,
            ...(isSamePlan
              ? {}
              : {
                  pendingPlanId: plan.id,
                  pendingPlanRequestedAt: new Date(),
                }),
          },
        });
      } else {
        await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId: plan.id,
            asaasCustomerId,
            asaasSubId: result.asaasSubId,
            status: 'TRIAL',
          },
        });
      }

      // Tenant só vira ACTIVE pelo webhook de pagamento.
      return {
        invoiceUrl: result.invoiceUrl,
        asaasSubId: result.asaasSubId,
      };
    });
  }
}
