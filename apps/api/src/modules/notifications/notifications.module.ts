import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AuditLogModule } from '../audit-log/audit-log.module';
import {
  MockPlatformEmailAdapter,
  ResendPlatformEmailAdapter,
  type PlatformEmailAdapter,
} from './adapters/email.adapter';
import {
  LiveWhatsAppMetaAdapter,
  MockWhatsAppMetaAdapter,
  type WhatsAppMetaAdapter,
} from './adapters/whatsapp-meta.adapter';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import {
  EMAIL_ADAPTER,
  WHATSAPP_ADAPTER,
  WhatsappSendProcessor,
} from './whatsapp-send.processor';

function createWhatsAppAdapter(): WhatsAppMetaAdapter {
  const mode = (process.env.WHATSAPP_ADAPTER_MODE ?? 'mock').toLowerCase();
  if (
    mode === 'live' &&
    process.env.WHATSAPP_PHONE_NUMBER_ID &&
    process.env.WHATSAPP_ACCESS_TOKEN
  ) {
    return new LiveWhatsAppMetaAdapter({
      apiUrl: process.env.WHATSAPP_API_URL ?? 'https://graph.facebook.com/v21.0',
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
      accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
      appSecret: process.env.WHATSAPP_APP_SECRET,
    });
  }
  return new MockWhatsAppMetaAdapter();
}

function createEmailAdapter(): PlatformEmailAdapter {
  const mode = (process.env.EMAIL_ADAPTER_MODE ?? 'mock').toLowerCase();
  if (mode === 'live' && process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
    return new ResendPlatformEmailAdapter({
      apiKey: process.env.RESEND_API_KEY,
      from: process.env.EMAIL_FROM,
    });
  }
  return new MockPlatformEmailAdapter();
}

@Module({
  imports: [
    AuditLogModule,
    BullModule.registerQueue({
      name: 'whatsapp-send',
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    { provide: WHATSAPP_ADAPTER, useFactory: createWhatsAppAdapter },
    { provide: EMAIL_ADAPTER, useFactory: createEmailAdapter },
    WhatsappSendProcessor,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
