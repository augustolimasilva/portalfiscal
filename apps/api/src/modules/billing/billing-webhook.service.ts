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
    const event = await this.platformPrisma.billingWebhookEvent.findUnique({
      where: { asaasEventId },
    });
    if (!event) return;
    if (event.status === 'PROCESSED' || event.status === 'IGNORED') return;

    const subscription = await this.resolveSubscription(event);
    if (!subscription) {
      await this.markIgnored(event.id, 'SUBSCRIPTION_NOT_FOUND');
      return;
    }

    await this.platformPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${subscription.id}::text, 0))
      `;

      // Re-lê eventos RECEIVED da assinatura em ordem de chegada.
      // Só filtra por asaasSubId quando ele existe — `undefined` no OR
      // remove o predicado e poderia casar eventos de outros tenants.
      const orFilters: Array<{
        subscriptionId?: string;
        asaasSubId?: string;
        asaasEventId?: string;
      }> = [{ subscriptionId: subscription.id }, { asaasEventId }];
      if (subscription.asaasSubId) {
        orFilters.push({ asaasSubId: subscription.asaasSubId });
      }

      // RECEIVED (novo) + FAILED (retry após ASAAS_UNAVAILABLE). Sem FAILED o
      // fallback attempts>=5 e o reprocesso pós-instabilidade nunca rodavam.
      const events = await tx.billingWebhookEvent.findMany({
        where: {
          status: { in: ['RECEIVED', 'FAILED'] },
          OR: orFilters,
        },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      });

      // Incrementa attempts e passa o valor já atualizado ao applyAsaasState
      // (senão o fallback >= 5 lia o valor antigo em memória e nunca disparava).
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

      await this.applyAsaasState(tx, subscription.id, withAttempts);
    });
  }

  private async resolveSubscription(event: {
    asaasSubId: string | null;
    payloadJson: Prisma.JsonValue;
  }) {
    if (event.asaasSubId) {
      const bySub = await this.platformPrisma.subscription.findFirst({
        where: { asaasSubId: event.asaasSubId },
      });
      if (bySub) return bySub;
    }

    const payload = event.payloadJson as AsaasWebhookBody;
    const customerId =
      payload.subscription?.customer ?? payload.payment?.customer ?? null;
    if (!customerId) return null;

    return this.platformPrisma.subscription.findFirst({
      where: { asaasCustomerId: customerId },
      orderBy: { createdAt: 'desc' },
    });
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

    const remoteSub = await this.asaas.getSubscription(sub.asaasSubId);

    if (!remoteSub) {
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
      return;
    }

    const desired = await this.computeDesiredState(sub, remoteSub, events);

    // SUSPENDED nunca muda por webhook
    if (sub.tenant.status === 'SUSPENDED') {
      desired.tenantStatus = 'SUSPENDED';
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

  private async computeDesiredState(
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

    if (remoteDeleted) {
      // CA-69.19/20: assinatura e tenant ficam CANCELED; o acesso FULL
      // continua só enquanto current_period_end estiver no futuro.
      subscriptionStatus = 'CANCELED';
      if (sub.tenant.status !== 'SUSPENDED') {
        tenantStatus = 'CANCELED';
      }
    } else {
      let hasConfirmed = false;
      let hasOverdue = false;

      for (const ev of events) {
        if (
          ev.eventType === 'PAYMENT_CONFIRMED' ||
          ev.eventType === 'PAYMENT_RECEIVED'
        ) {
          if (ev.asaasPaymentId) {
            const payment = await this.asaas.getPayment(ev.asaasPaymentId);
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
            const payment = await this.asaas.getPayment(ev.asaasPaymentId);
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

      const openOverdue = await this.asaas.listOpenPayments(remoteSub.id);

      // CA-69.45 / Arq. 2.1: cobrança OVERDUE em aberto prevalece sobre
      // pagamento antigo confirmado — não reativa PAST_DUE.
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
        if (sub.tenant.status !== 'SUSPENDED') {
          tenantStatus = 'PAST_DUE';
        }
      } else if (hasConfirmed && remoteSub.status === 'ACTIVE') {
        subscriptionStatus = 'ACTIVE';
        if (sub.tenant.status !== 'SUSPENDED') {
          tenantStatus = 'ACTIVE';
        }
        if (sub.pendingPlanId) {
          planId = sub.pendingPlanId;
          clearPending = true;
        }
      } else if (hasOverdue) {
        subscriptionStatus = 'OVERDUE';
        if (sub.tenant.status !== 'SUSPENDED') {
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

    let nextSubStatus = sub.status;
    let nextTenantStatus = sub.tenant.status;

    if (ev.eventType === 'PAYMENT_OVERDUE') {
      nextSubStatus = 'OVERDUE';
      if (sub.tenant.status !== 'SUSPENDED') nextTenantStatus = 'PAST_DUE';
    } else if (
      ev.eventType === 'PAYMENT_CONFIRMED' ||
      ev.eventType === 'PAYMENT_RECEIVED'
    ) {
      nextSubStatus = 'ACTIVE';
      if (sub.tenant.status !== 'SUSPENDED') nextTenantStatus = 'ACTIVE';
    } else if (ev.eventType === 'SUBSCRIPTION_DELETED') {
      nextSubStatus = 'CANCELED';
      if (sub.tenant.status !== 'SUSPENDED') {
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
        status: 'PROCESSED',
        ignoredReason: 'FALLBACK_EVENT_DATE',
        processedAt: new Date(),
      },
    });
  }

  private async markIgnored(id: string, reason: string): Promise<void> {
    await this.platformPrisma.billingWebhookEvent.update({
      where: { id },
      data: {
        status: 'IGNORED',
        ignoredReason: reason,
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
