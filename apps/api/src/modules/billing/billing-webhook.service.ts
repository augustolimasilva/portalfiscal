import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Prisma } from '@saas-fiscal/database';
import type { Queue } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import {
  ASAAS_BILLING_ADAPTER,
  type AsaasBillingAdapter,
} from './asaas-billing.adapter';
import {
  isSubscriptionBillingEvent,
  shouldSupersedeSubscriptionBillingEvent,
} from './billing-webhook-stale';

const TREATED_EVENTS = new Set([
  'PAYMENT_CONFIRMED',
  'PAYMENT_RECEIVED',
  'PAYMENT_OVERDUE',
  'SUBSCRIPTION_DELETED',
]);

export type AsaasWebhookBody = {
  id?: string;
  event?: string;
  dateCreated?: string;
  payment?: {
    id?: string;
    subscription?: string;
    customer?: string;
    status?: string;
    dueDate?: string;
    paymentDate?: string;
    value?: number;
    invoiceUrl?: string;
  };
  subscription?: {
    id?: string;
    customer?: string;
    status?: string;
    nextDueDate?: string;
  };
};

type Tx = Prisma.TransactionClient;

@Injectable()
export class BillingWebhookService {
  private readonly logger = new Logger(BillingWebhookService.name);

  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    @Inject(ASAAS_BILLING_ADAPTER)
    private readonly asaas: AsaasBillingAdapter,
    @InjectQueue('billing-webhook') private readonly queue: Queue,
  ) {}

  verifyToken(headerToken: string | undefined): boolean {
    return this.asaas.verifyWebhookToken(headerToken);
  }

  /**
   * Recepção: grava evento com dedupe e enfileira. Token já validado no controller.
   */
  async receive(body: AsaasWebhookBody): Promise<{ ok: true }> {
    const eventType =
      typeof body.event === 'string' && body.event.length > 0
        ? body.event
        : 'UNKNOWN';
    const rawId =
      typeof body.id === 'string' && body.id.length > 0 ? body.id : null;
    const asaasEventId =
      rawId ??
      `malformed:${createHash('sha256').update(JSON.stringify(body)).digest('hex')}`;

    const asaasSubId =
      body.subscription?.id ?? body.payment?.subscription ?? null;
    const asaasPaymentId = body.payment?.id ?? null;
    const eventCreatedAt = parseAsaasDate(body.dateCreated);
    const ignoredReason =
      rawId == null
        ? 'MALFORMED'
        : TREATED_EVENTS.has(eventType)
          ? null
          : 'UNKNOWN_EVENT_TYPE';

    const inserted = await this.platformPrisma.$executeRaw`
      INSERT INTO billing_webhook_events (
        id, asaas_event_id, event_type, asaas_sub_id, asaas_payment_id,
        payload_json, event_created_at, status, ignored_reason, attempts,
        received_at
      ) VALUES (
        CAST(${randomUUID()} AS uuid),
        ${asaasEventId},
        ${eventType},
        ${asaasSubId},
        ${asaasPaymentId},
        ${JSON.stringify(body)}::jsonb,
        ${eventCreatedAt},
        CAST('RECEIVED' AS "BillingWebhookStatus"),
        ${ignoredReason},
        0,
        NOW()
      )
      ON CONFLICT (asaas_event_id) DO NOTHING
    `;

    if (inserted === 0) {
      // R3-O1: reenvio HTTP do mesmo evento FAILED reenfileira na hora (não espera o sweep).
      const existing = await this.platformPrisma.billingWebhookEvent.findUnique({
        where: { asaasEventId },
        select: { status: true, attempts: true },
      });
      if (
        existing?.status === 'FAILED' &&
        existing.attempts < 5
      ) {
        await this.queue.add(
          'asaas-webhook',
          { asaasEventId },
          {
            jobId: `retry:${asaasEventId}:${Date.now()}`,
            attempts: 10,
            backoff: { type: 'exponential', delay: 2_000 },
            removeOnComplete: 1000,
            removeOnFail: 5000,
          },
        );
      }
      return { ok: true };
    }

    if (ignoredReason != null) {
      await this.platformPrisma.billingWebhookEvent.update({
        where: { asaasEventId },
        data: {
          status: 'IGNORED',
          ignoredReason,
          processedAt: new Date(),
        },
      });
      return { ok: true };
    }

    await this.queue.add(
      'asaas-webhook',
      { asaasEventId },
      {
        jobId: asaasEventId,
        attempts: 10,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    return { ok: true };
  }

  async processEvent(asaasEventId: string): Promise<void> {
    // 1) Sob advisory lock: status terminal + claim de RECEIVED/FAILED (sem HTTP).
    const batch = await this.claimEventsForProcessing(asaasEventId);
    if (!batch) return;

    const { subscriptionId, asaasSubId, events } = batch;

    if (!asaasSubId) {
      await this.platformPrisma.$transaction(async (tx) => {
        await this.withSubscriptionLock(tx, subscriptionId);
        for (const ev of events) {
          await this.markIgnoredTx(tx, ev.id, 'SUBSCRIPTION_NOT_FOUND');
        }
      });
      return;
    }

    // 2) HTTP ao Asaas fora da transação (timeout no adapter); serialização
    //    por tenant fica nos locks das fases 1 e 3.
    const remoteSub = await this.asaas.getSubscription(asaasSubId);

    if (!remoteSub) {
      await this.platformPrisma.$transaction(async (tx) => {
        await this.withSubscriptionLock(tx, subscriptionId);
        await this.applyAsaasUnavailable(tx, subscriptionId, events);
      });
      return;
    }

    const paymentById = new Map<
      string,
      Awaited<ReturnType<AsaasBillingAdapter['getPayment']>>
    >();
    for (const ev of events) {
      if (!ev.asaasPaymentId || paymentById.has(ev.asaasPaymentId)) continue;
      if (
        ev.eventType === 'PAYMENT_CONFIRMED' ||
        ev.eventType === 'PAYMENT_RECEIVED' ||
        ev.eventType === 'PAYMENT_OVERDUE'
      ) {
        paymentById.set(
          ev.asaasPaymentId,
          await this.asaas.getPayment(ev.asaasPaymentId),
        );
      }
    }
    const openOverdue = await this.asaas.listOpenPayments(remoteSub.id);

    // 3) Persistência sob o mesmo advisory lock.
    await this.platformPrisma.$transaction(async (tx) => {
      await this.withSubscriptionLock(tx, subscriptionId);
      await this.applyAsaasState(
        tx,
        subscriptionId,
        events,
        remoteSub,
        paymentById,
        openOverdue,
      );
    });
  }

  /**
   * Claim sob advisory lock: checagem de PROCESSED/IGNORED só depois do lock
   * (evita job duplicado reconciliar com lista vazia).
   */
  private async claimEventsForProcessing(asaasEventId: string): Promise<{
    subscriptionId: string;
    asaasSubId: string | null;
    events: Array<{
      id: string;
      asaasEventId: string;
      eventType: string;
      asaasPaymentId: string | null;
      eventCreatedAt: Date | null;
      attempts: number;
    }>;
  } | null> {
    return this.platformPrisma.$transaction(async (tx) => {
      const event = await tx.billingWebhookEvent.findUnique({
        where: { asaasEventId },
      });
      if (!event) return null;

      const subscription = await this.resolveSubscription(tx, event);
      if (!subscription) {
        if (event.status === 'RECEIVED' || event.status === 'FAILED') {
          await this.markIgnoredTx(tx, event.id, 'SUBSCRIPTION_NOT_FOUND');
        }
        return null;
      }

      await this.withSubscriptionLock(tx, subscription.id);

      const fresh = await tx.billingWebhookEvent.findUnique({
        where: { asaasEventId },
      });
      if (!fresh) return null;
      if (fresh.status === 'PROCESSED' || fresh.status === 'IGNORED') {
        return null;
      }

      const orFilters: Array<{
        subscriptionId?: string;
        asaasSubId?: string;
        asaasEventId?: string;
      }> = [{ subscriptionId: subscription.id }, { asaasEventId }];
      if (subscription.asaasSubId) {
        orFilters.push({ asaasSubId: subscription.asaasSubId });
      }

      const events = await tx.billingWebhookEvent.findMany({
        where: {
          status: { in: ['RECEIVED', 'FAILED'] },
          OR: orFilters,
        },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      });

      const withAttempts: typeof events = [];
      for (const ev of events) {
        const updated = await tx.billingWebhookEvent.update({
          where: { id: ev.id },
          data: {
            subscriptionId: subscription.id,
            tenantId: subscription.tenantId,
            attempts: { increment: 1 },
          },
        });
        withAttempts.push(updated);
      }

      if (withAttempts.length === 0) return null;

      return {
        subscriptionId: subscription.id,
        asaasSubId: subscription.asaasSubId,
        events: withAttempts,
      };
    });
  }

  private async withSubscriptionLock(
    tx: Tx,
    subscriptionId: string,
  ): Promise<void> {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${subscriptionId}::text, 0))
    `;
  }

  private async resolveSubscription(
    db: Tx | PlatformPrismaService,
    event: {
      asaasSubId: string | null;
      payloadJson: Prisma.JsonValue;
    },
  ) {
    if (event.asaasSubId) {
      const bySub = await db.subscription.findFirst({
        where: { asaasSubId: event.asaasSubId },
      });
      if (bySub) return bySub;
    }

    const payload = event.payloadJson as AsaasWebhookBody;
    const customerId =
      payload.subscription?.customer ?? payload.payment?.customer ?? null;
    if (!customerId) return null;

    return db.subscription.findFirst({
      where: { asaasCustomerId: customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async applyAsaasUnavailable(
    tx: Tx,
    subscriptionId: string,
    events: Array<{
      id: string;
      eventCreatedAt: Date | null;
      attempts: number;
    }>,
  ): Promise<void> {
    const sub = await tx.subscription.findUnique({
      where: { id: subscriptionId },
    });
    if (!sub) return;

    for (const ev of events) {
      if (
        ev.attempts >= 5 &&
        ev.eventCreatedAt &&
        sub.lastEventAt &&
        ev.eventCreatedAt.getTime() < sub.lastEventAt.getTime()
      ) {
        await this.markIgnoredTx(tx, ev.id, 'OUT_OF_ORDER');
        continue;
      }
      if (ev.attempts >= 5) {
        await this.applyEventFallback(tx, sub.id, ev.id);
        continue;
      }
      await tx.billingWebhookEvent.update({
        where: { id: ev.id },
        data: { status: 'FAILED', lastError: 'ASAAS_UNAVAILABLE' },
      });
    }
  }

  private async applyAsaasState(
    tx: Tx,
    subscriptionId: string,
    events: Array<{
      id: string;
      asaasEventId: string;
      eventType: string;
      asaasPaymentId: string | null;
      eventCreatedAt: Date | null;
      attempts: number;
    }>,
    remoteSub: { id: string; status: string; nextDueDate: string | null },
    paymentById: Map<
      string,
      Awaited<ReturnType<AsaasBillingAdapter['getPayment']>>
    >,
    openOverdue: Awaited<ReturnType<AsaasBillingAdapter['listOpenPayments']>>,
  ): Promise<void> {
    const sub = await tx.subscription.findUnique({
      where: { id: subscriptionId },
      include: { tenant: true },
    });
    if (!sub?.asaasSubId) {
      for (const ev of events) {
        await this.markIgnoredTx(tx, ev.id, 'SUBSCRIPTION_NOT_FOUND');
      }
      return;
    }

    const isLatestSubscription = await this.isLatestSubscriptionForTenant(
      tx,
      sub.tenantId,
      sub.id,
    );
    const desired = this.computeDesiredState(
      sub,
      remoteSub,
      events,
      paymentById,
      openOverdue,
      isLatestSubscription,
    );

    // SUSPENDED nunca muda por webhook (CA-70.26).
    // CANCELED só reativa pelo backoffice (decisão Augusto 30/12).
    if (sub.tenant.status === 'SUSPENDED') {
      desired.tenantStatus = 'SUSPENDED';
    }
    if (sub.tenant.status === 'CANCELED') {
      desired.tenantStatus = 'CANCELED';
    }

    const prev = {
      tenantStatus: sub.tenant.status,
      subscriptionStatus: sub.status,
      planId: sub.planId,
      tenantPlanId: sub.tenant.planId,
    };

    const statusChanged =
      desired.tenantStatus !== prev.tenantStatus ||
      desired.subscriptionStatus !== prev.subscriptionStatus ||
      desired.planId !== prev.planId ||
      (desired.clearPending && sub.pendingPlanId != null);

    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: desired.subscriptionStatus,
        currentPeriodEnd: desired.currentPeriodEnd,
        planId: desired.planId,
        lastEventAt: desired.lastEventAt ?? sub.lastEventAt,
        ...(desired.clearPending
          ? { pendingPlanId: null, pendingPlanRequestedAt: null }
          : {}),
      },
    });

    if (
      desired.tenantStatus !== prev.tenantStatus ||
      desired.planId !== prev.tenantPlanId
    ) {
      await tx.tenant.update({
        where: { id: sub.tenantId },
        data: {
          status: desired.tenantStatus as
            | 'TRIAL'
            | 'ACTIVE'
            | 'PAST_DUE'
            | 'SUSPENDED'
            | 'CANCELED',
          ...(desired.planId !== prev.tenantPlanId
            ? { planId: desired.planId }
            : {}),
        },
      });
    }

    if (statusChanged) {
      const trigger = events[events.length - 1];
      await tx.auditLog.create({
        data: {
          actorType: 'SYSTEM',
          actorId: 'asaas-webhook',
          tenantId: sub.tenantId,
          action: 'TENANT_BILLING_STATUS_CHANGED',
          targetType: 'tenant',
          targetId: sub.tenantId,
          payloadJson: {
            asaasEventId: trigger?.asaasEventId ?? null,
            previous: prev,
            next: {
              tenantStatus: desired.tenantStatus,
              subscriptionStatus: desired.subscriptionStatus,
              planId: desired.planId,
            },
          },
        },
      });
    }

    for (const ev of events) {
      const superseded = desired.supersededEventIds.has(ev.id);
      await tx.billingWebhookEvent.update({
        where: { id: ev.id },
        data: {
          status: superseded ? 'IGNORED' : 'PROCESSED',
          ignoredReason: superseded ? 'SUPERSEDED' : null,
          processedAt: new Date(),
          subscriptionId: sub.id,
          tenantId: sub.tenantId,
        },
      });
    }
  }

  private async isLatestSubscriptionForTenant(
    tx: Tx,
    tenantId: string,
    subscriptionId: string,
  ): Promise<boolean> {
    const latest = await tx.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return latest?.id === subscriptionId;
  }

  private computeDesiredState(
    sub: {
      id: string;
      tenantId: string;
      planId: string;
      status: string;
      pendingPlanId: string | null;
      pendingPlanRequestedAt: Date | null;
      lastEventAt: Date | null;
      asaasSubId: string | null;
      currentPeriodEnd: Date | null;
      tenant: { status: string; trialEndsAt: Date | null; planId: string };
    },
    remoteSub: { id: string; status: string; nextDueDate: string | null },
    events: Array<{
      id: string;
      eventType: string;
      asaasPaymentId: string | null;
      eventCreatedAt: Date | null;
    }>,
    paymentById: Map<
      string,
      Awaited<ReturnType<AsaasBillingAdapter['getPayment']>>
    >,
    openOverdue: Awaited<ReturnType<AsaasBillingAdapter['listOpenPayments']>>,
    isLatestSubscription: boolean,
  ) {
    const supersededEventIds = new Set<string>();
    let subscriptionStatus = sub.status;
    let tenantStatus = sub.tenant.status;
    let planId = sub.planId;
    let clearPending = false;
    let lastEventAt = sub.lastEventAt;

    const remoteDeleted =
      remoteSub.status === 'DELETED' ||
      remoteSub.status === 'INACTIVE' ||
      events.some((e) => e.eventType === 'SUBSCRIPTION_DELETED');

    // Eventos de assinatura/pagamento que não é a vigente (após reativação
    // no backoffice) ou DELETE já CANCELED: SUPERSEDED — não altera tenant.
    const staleSubscription = !isLatestSubscription;

    if (remoteDeleted) {
      // CA-69.19/20: assinatura e tenant ficam CANCELED; o acesso FULL
      // continua só enquanto current_period_end estiver no futuro.
      subscriptionStatus = 'CANCELED';
      const staleDelete = shouldSupersedeSubscriptionBillingEvent({
        isLatestSubscription,
        subscriptionStatus: sub.status,
        eventType: 'SUBSCRIPTION_DELETED',
      });
      if (
        !staleDelete &&
        sub.tenant.status !== 'SUSPENDED' &&
        sub.tenant.status !== 'CANCELED'
      ) {
        tenantStatus = 'CANCELED';
      } else if (staleDelete) {
        for (const ev of events) {
          if (ev.eventType === 'SUBSCRIPTION_DELETED') {
            supersededEventIds.add(ev.id);
          }
        }
      }
    } else if (staleSubscription) {
      for (const ev of events) {
        if (isSubscriptionBillingEvent(ev.eventType)) {
          supersededEventIds.add(ev.id);
        }
        if (ev.eventCreatedAt) {
          if (!lastEventAt || ev.eventCreatedAt > lastEventAt) {
            lastEventAt = ev.eventCreatedAt;
          }
        }
      }
      // openOverdue/hasOverdue/confirmed de sub antiga NÃO rebaixam tenant.
    } else {
      let hasConfirmed = false;
      let hasOverdue = false;

      for (const ev of events) {
        if (
          ev.eventType === 'PAYMENT_CONFIRMED' ||
          ev.eventType === 'PAYMENT_RECEIVED'
        ) {
          if (ev.asaasPaymentId) {
            const payment = paymentById.get(ev.asaasPaymentId) ?? null;
            if (
              !payment ||
              payment.status === 'CONFIRMED' ||
              payment.status === 'RECEIVED'
            ) {
              hasConfirmed = true;
            }
          } else {
            hasConfirmed = true;
          }
        }

        if (ev.eventType === 'PAYMENT_OVERDUE') {
          if (ev.asaasPaymentId) {
            const payment = paymentById.get(ev.asaasPaymentId) ?? null;
            if (!payment || payment.status === 'OVERDUE') {
              hasOverdue = true;
            } else if (
              payment.status === 'CONFIRMED' ||
              payment.status === 'RECEIVED'
            ) {
              supersededEventIds.add(ev.id);
            }
          } else {
            hasOverdue = true;
          }
        }

        if (ev.eventCreatedAt) {
          if (!lastEventAt || ev.eventCreatedAt > lastEventAt) {
            lastEventAt = ev.eventCreatedAt;
          }
        }
      }

      // CA-69.45 / Arq. 2.1: cobrança OVERDUE em aberto prevalece sobre
      // pagamento antigo confirmado — não reativa PAST_DUE.
      // Só vale para a assinatura vigente (ramo !staleSubscription).
      if (openOverdue.length > 0) {
        for (const ev of events) {
          if (
            ev.eventType === 'PAYMENT_CONFIRMED' ||
            ev.eventType === 'PAYMENT_RECEIVED'
          ) {
            supersededEventIds.add(ev.id);
          }
        }
        subscriptionStatus = 'OVERDUE';
        if (
          sub.tenant.status !== 'SUSPENDED' &&
          sub.tenant.status !== 'CANCELED'
        ) {
          tenantStatus = 'PAST_DUE';
        }
      } else if (hasConfirmed && remoteSub.status === 'ACTIVE') {
        subscriptionStatus = 'ACTIVE';
        if (
          sub.tenant.status !== 'SUSPENDED' &&
          sub.tenant.status !== 'CANCELED'
        ) {
          tenantStatus = 'ACTIVE';
        }
        if (sub.pendingPlanId) {
          planId = sub.pendingPlanId;
          clearPending = true;
        }
      } else if (hasOverdue) {
        subscriptionStatus = 'OVERDUE';
        if (
          sub.tenant.status !== 'SUSPENDED' &&
          sub.tenant.status !== 'CANCELED'
        ) {
          tenantStatus = 'PAST_DUE';
        }
      } else if (remoteSub.status === 'ACTIVE') {
        subscriptionStatus = 'ACTIVE';
        if (
          sub.tenant.status === 'PAST_DUE' ||
          sub.tenant.status === 'TRIAL'
        ) {
          tenantStatus = 'ACTIVE';
        }
      }
    }

    const periodFromRemote = remoteSub.nextDueDate
      ? parseAsaasDate(remoteSub.nextDueDate)
      : null;

    let currentPeriodEnd = periodFromRemote ?? sub.currentPeriodEnd;
    // CANCELED sem period end → bloqueio imediato (ponto 6): grava agora se nulo
    if (subscriptionStatus === 'CANCELED' && currentPeriodEnd == null) {
      currentPeriodEnd = periodFromRemote ?? new Date();
    }

    return {
      subscriptionStatus,
      tenantStatus,
      planId,
      currentPeriodEnd,
      clearPending,
      lastEventAt,
      supersededEventIds,
    };
  }

  private async applyEventFallback(
    tx: Tx,
    subscriptionId: string,
    eventId: string,
  ): Promise<void> {
    const ev = await tx.billingWebhookEvent.findUnique({
      where: { id: eventId },
    });
    const sub = await tx.subscription.findUnique({
      where: { id: subscriptionId },
      include: { tenant: true },
    });
    if (!ev || !sub) return;

    const isLatestSubscription = await this.isLatestSubscriptionForTenant(
      tx,
      sub.tenantId,
      sub.id,
    );

    let nextSubStatus = sub.status;
    let nextTenantStatus = sub.tenant.status;
    const superseded = shouldSupersedeSubscriptionBillingEvent({
      isLatestSubscription,
      subscriptionStatus: sub.status,
      eventType: ev.eventType,
    });

    if (superseded) {
      // Mantém o tenant (ex.: reativado ACTIVE/TRIAL). DELETE ainda marca a
      // assinatura antiga como CANCELED; overdue/confirmed não alteram status.
      if (ev.eventType === 'SUBSCRIPTION_DELETED') {
        nextSubStatus = 'CANCELED';
      }
    } else if (ev.eventType === 'PAYMENT_OVERDUE') {
      nextSubStatus = 'OVERDUE';
      if (
        sub.tenant.status !== 'SUSPENDED' &&
        sub.tenant.status !== 'CANCELED'
      ) {
        nextTenantStatus = 'PAST_DUE';
      }
    } else if (
      ev.eventType === 'PAYMENT_CONFIRMED' ||
      ev.eventType === 'PAYMENT_RECEIVED'
    ) {
      nextSubStatus = 'ACTIVE';
      if (
        sub.tenant.status !== 'SUSPENDED' &&
        sub.tenant.status !== 'CANCELED'
      ) {
        nextTenantStatus = 'ACTIVE';
      }
    } else if (ev.eventType === 'SUBSCRIPTION_DELETED') {
      nextSubStatus = 'CANCELED';
      if (
        sub.tenant.status !== 'SUSPENDED' &&
        sub.tenant.status !== 'CANCELED'
      ) {
        nextTenantStatus = 'CANCELED';
      }
    }

    const changed =
      nextSubStatus !== sub.status || nextTenantStatus !== sub.tenant.status;

    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: nextSubStatus,
        lastEventAt: ev.eventCreatedAt ?? new Date(),
      },
    });
    if (nextTenantStatus !== sub.tenant.status) {
      await tx.tenant.update({
        where: { id: sub.tenantId },
        data: {
          status: nextTenantStatus as
            | 'TRIAL'
            | 'ACTIVE'
            | 'PAST_DUE'
            | 'SUSPENDED'
            | 'CANCELED',
        },
      });
    }
    if (changed) {
      await tx.auditLog.create({
        data: {
          actorType: 'SYSTEM',
          actorId: 'asaas-webhook',
          tenantId: sub.tenantId,
          action: 'TENANT_BILLING_STATUS_CHANGED',
          targetType: 'tenant',
          targetId: sub.tenantId,
          payloadJson: {
            asaasEventId: ev.asaasEventId,
            fallback: 'FALLBACK_EVENT_DATE',
            previous: {
              tenantStatus: sub.tenant.status,
              subscriptionStatus: sub.status,
            },
            next: {
              tenantStatus: nextTenantStatus,
              subscriptionStatus: nextSubStatus,
            },
          },
        },
      });
    }
    await tx.billingWebhookEvent.update({
      where: { id: ev.id },
      data: {
        status: superseded ? 'IGNORED' : 'PROCESSED',
        ignoredReason: superseded ? 'SUPERSEDED' : 'FALLBACK_EVENT_DATE',
        processedAt: new Date(),
      },
    });
  }

  private async markIgnoredTx(
    tx: Tx,
    id: string,
    reason: string,
  ): Promise<void> {
    await tx.billingWebhookEvent.update({
      where: { id },
      data: {
        status: 'IGNORED',
        ignoredReason: reason,
        processedAt: new Date(),
      },
    });
  }
}

function parseAsaasDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00.000Z`);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    const asSp = new Date(`${value.replace(' ', 'T')}-03:00`);
    if (!Number.isNaN(asSp.getTime())) return asSp;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
