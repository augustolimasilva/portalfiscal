import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import {
  ErrorCodes,
  type NotificationTemplateName,
} from '@saas-fiscal/shared';
import type { Job } from 'bullmq';

import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { PlatformEmailAdapter } from './adapters/email.adapter';
import type { WhatsAppMetaAdapter } from './adapters/whatsapp-meta.adapter';
import { buildEmailContent } from './message-templates';

export type WhatsappSendJobData = {
  tenantId: string;
  notificationId: string;
};

export const WHATSAPP_ADAPTER = 'WHATSAPP_ADAPTER';
export const EMAIL_ADAPTER = 'EMAIL_ADAPTER';

@Processor('whatsapp-send', {
  concurrency: 5,
  lockDuration: 20_000,
})
export class WhatsappSendProcessor extends WorkerHost {
  private readonly logger = new Logger(WhatsappSendProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(WHATSAPP_ADAPTER) private readonly whatsapp: WhatsAppMetaAdapter,
    @Inject(EMAIL_ADAPTER) private readonly email: PlatformEmailAdapter,
  ) {
    super();
  }

  override async process(job: Job<WhatsappSendJobData>): Promise<void> {
    const { tenantId, notificationId } = job.data;

    const message = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.notificationMessage.findFirst({
        where: { id: notificationId, tenantId },
      });
    });

    if (!message) {
      this.logger.warn(`notification ${notificationId} não encontrada`);
      return;
    }

    // Guardrail obrigatório: recusa envio se confirmedBy for nulo
    // (inclusive se o job entrar por outro caminho).
    if (!message.confirmedBy) {
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.notificationMessage.update({
          where: { id: message.id },
          data: {
            status: 'FAILED',
            errorMessage: 'NOTIFICATION_NOT_CONFIRMED',
          },
        });
      });
      throw new ApiException(
        ErrorCodes.NOTIFICATION_NOT_CONFIRMED,
        'Envio recusado: confirmedBy nulo',
        400,
      );
    }

    const variables =
      message.variablesJson && typeof message.variablesJson === 'object'
        ? (message.variablesJson as Record<string, string>)
        : {};

    try {
      let providerMessageId: string;
      if (message.channel === 'WHATSAPP') {
        const result = await this.whatsapp.sendApprovedTemplate({
          phoneNumberE164: message.recipient,
          templateName: message.templateName,
          languageCode: 'pt_BR',
          bodyVariables: [
            variables.clienteNome ?? '',
            variables.competencia ?? '',
            variables.riscoBrl ?? '',
            variables.qtdDivergencias ?? '',
          ],
        });
        providerMessageId = result.providerMessageId;
      } else {
        const email = buildEmailContent(
          message.templateName as NotificationTemplateName,
          variables,
        );
        const result = await this.email.send({
          to: message.recipient,
          subject: email.subject,
          bodyText: message.bodyPreview || email.body,
        });
        providerMessageId = result.providerMessageId;
      }

      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.notificationMessage.update({
          where: { id: message.id },
          data: {
            status: 'SENT',
            providerMessageId,
            sentAt: new Date(),
            errorMessage: null,
          },
        });
      });
    } catch (error) {
      const errMsg =
        error instanceof Error ? error.message.slice(0, 500) : 'send_failed';
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.notificationMessage.update({
          where: { id: message.id },
          data: { status: 'FAILED', errorMessage: errMsg },
        });
      });
      throw error;
    }
  }
}
