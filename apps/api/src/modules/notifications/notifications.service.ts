import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type ListNotificationsQuery,
  type NotificationPreviewRequest,
  type NotificationTemplateName,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';
import type { Queue } from 'bullmq';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
  buildEmailContent,
  buildWhatsAppBody,
} from './message-templates';
import type { WhatsappSendJobData } from './whatsapp-send.processor';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly auditLog: AuditLogService,
    @InjectQueue('whatsapp-send') private readonly sendQueue: Queue,
  ) {}

  async preview(
    user: TenantAuthContext,
    body: NotificationPreviewRequest,
  ) {
    this.assertNotViewer(user);
    await this.assertClientScope(user, body.clientId);
    await this.requireClient(user.tenantId, body.clientId);

    const vars = body.variables ?? {};
    const bodyPreview =
      body.channel === 'WHATSAPP'
        ? buildWhatsAppBody(body.templateName as NotificationTemplateName, vars)
        : buildEmailContent(body.templateName as NotificationTemplateName, vars)
            .body;

    // Garantia: CRC sempre na prévia
    const withCrc = bodyPreview.includes(CRC_DISCLAIMER)
      ? bodyPreview
      : `${bodyPreview}\n\n${CRC_DISCLAIMER}`;

    const created = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.notificationMessage.create({
        data: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          channel: body.channel,
          templateName: body.templateName,
          recipient: body.recipient,
          bodyPreview: withCrc,
          variablesJson: vars as Prisma.InputJsonValue,
          status: 'PENDING_CONFIRMATION',
        },
      });
    });

    return {
      id: created.id,
      channel: created.channel,
      templateName: created.templateName,
      recipient: created.recipient,
      bodyPreview: created.bodyPreview,
      status: created.status,
      meta: { disclaimer: CRC_DISCLAIMER },
    };
  }

  async confirmSend(
    user: TenantAuthContext,
    notificationId: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertNotViewer(user);

    const message = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.notificationMessage.findFirst({
        where: { id: notificationId, tenantId: user.tenantId },
      });
    });
    if (!message) {
      throw new ApiException(
        ErrorCodes.NOTIFICATION_NOT_FOUND,
        'Notificação não encontrada',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.assertClientScope(user, message.clientId);

    if (message.status !== 'PENDING_CONFIRMATION') {
      throw new ApiException(
        ErrorCodes.NOTIFICATION_INVALID_STATUS,
        'Somente mensagens em PENDING_CONFIRMATION podem ser confirmadas',
        HttpStatus.BAD_REQUEST,
        { status: message.status },
      );
    }

    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.notificationMessage.update({
        where: { id: message.id },
        data: {
          confirmedBy: user.userId,
          confirmedAt: new Date(),
          status: 'QUEUED',
        },
      });
    });

    const job = await this.sendQueue.add(
      'send',
      {
        tenantId: user.tenantId,
        notificationId: updated.id,
      } satisfies WhatsappSendJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'NOTIFICATION_CONFIRM_SEND',
      targetType: 'notification_message',
      targetId: updated.id,
      payloadJson: {
        channel: updated.channel,
        templateName: updated.templateName,
        jobId: String(job.id),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      id: updated.id,
      status: updated.status,
      confirmedBy: updated.confirmedBy,
      confirmedAt: updated.confirmedAt?.toISOString() ?? null,
      jobId: String(job.id),
    };
  }

  async list(user: TenantAuthContext, query: ListNotificationsQuery) {
    const clientFilter = await this.resolveClientFilter(user, query.clientId);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where: Prisma.NotificationMessageWhereInput = {
        tenantId: user.tenantId,
        ...(clientFilter ? { clientId: clientFilter } : {}),
      };
      const [total, rows] = await Promise.all([
        tx.notificationMessage.count({ where }),
        tx.notificationMessage.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          channel: row.channel,
          templateName: row.templateName,
          recipient: row.recipient,
          bodyPreview: row.bodyPreview,
          status: row.status,
          providerMessageId: row.providerMessageId,
          confirmedBy: row.confirmedBy,
          confirmedAt: row.confirmedAt?.toISOString() ?? null,
          sentAt: row.sentAt?.toISOString() ?? null,
          errorMessage: row.errorMessage,
          createdAt: row.createdAt.toISOString(),
        })),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
          disclaimer: CRC_DISCLAIMER,
        },
      };
    });
  }

  private assertNotViewer(user: TenantAuthContext): void {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode enviar alertas');
    }
  }

  private async assertClientScope(
    user: TenantAuthContext,
    clientId: string,
  ): Promise<void> {
    if (user.role !== 'FISCAL_ANALYST') return;
    const allowed = await this.clientScope.isAssigned(user, clientId);
    if (!allowed) {
      throw ApiException.forbidden(
        'Cliente fora da carteira atribuída ao analista',
        ErrorCodes.CLIENT_NOT_ASSIGNED,
      );
    }
  }

  private async resolveClientFilter(
    user: TenantAuthContext,
    clientId?: string,
  ): Promise<string | { in: string[] } | undefined> {
    if (clientId) {
      await this.assertClientScope(user, clientId);
      return clientId;
    }
    if (user.role !== 'FISCAL_ANALYST') return undefined;
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { openQueueEnabled: true },
      });
      if (tenant?.openQueueEnabled) return undefined;
      const assignments = await tx.clientAssignment.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        select: { clientId: true },
      });
      return { in: assignments.map((a) => a.clientId) };
    });
  }

  private async requireClient(tenantId: string, clientId: string) {
    const client = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: clientId, tenantId },
        select: { id: true },
      });
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Cliente não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
  }
}
