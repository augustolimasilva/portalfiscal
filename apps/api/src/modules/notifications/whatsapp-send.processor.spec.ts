import { describe, expect, it, vi } from 'vitest';

import { MockPlatformEmailAdapter } from './adapters/email.adapter';
import { MockWhatsAppMetaAdapter } from './adapters/whatsapp-meta.adapter';
import { WhatsappSendProcessor } from './whatsapp-send.processor';

describe('WhatsappSendProcessor', () => {
  it('recusa envio quando confirmedBy é nulo', async () => {
    const update = vi.fn().mockResolvedValue({});
    const prisma = {
      withTenant: vi.fn(async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          notificationMessage: {
            findFirst: vi.fn().mockResolvedValue({
              id: 'n1',
              channel: 'WHATSAPP',
              templateName: 'alerta_divergencia_ibs_cbs_v1',
              recipient: '+5511999999999',
              bodyPreview: 'preview',
              variablesJson: {},
              confirmedBy: null,
              status: 'QUEUED',
            }),
            update,
          },
        }),
      ),
    };

    const processor = new WhatsappSendProcessor(
      prisma as never,
      new MockWhatsAppMetaAdapter(),
      new MockPlatformEmailAdapter(),
    );

    await expect(
      processor.process({
        data: { tenantId: 't1', notificationId: 'n1' },
      } as never),
    ).rejects.toMatchObject({ code: 'NOTIFICATION_NOT_CONFIRMED' });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: 'NOTIFICATION_NOT_CONFIRMED',
        }),
      }),
    );
  });

  it('envia WhatsApp quando confirmedBy está preenchido', async () => {
    const whatsapp = new MockWhatsAppMetaAdapter();
    const update = vi.fn().mockResolvedValue({});
    const prisma = {
      withTenant: vi.fn(async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          notificationMessage: {
            findFirst: vi.fn().mockResolvedValue({
              id: 'n2',
              channel: 'WHATSAPP',
              templateName: 'alerta_divergencia_ibs_cbs_v1',
              recipient: '+5511999999999',
              bodyPreview: 'preview com CRC',
              variablesJson: {
                clienteNome: 'Cliente',
                competencia: '2026-12',
                riscoBrl: '10.00',
                qtdDivergencias: '1',
              },
              confirmedBy: 'user-1',
              status: 'QUEUED',
            }),
            update,
          },
        }),
      ),
    };

    const processor = new WhatsappSendProcessor(
      prisma as never,
      whatsapp,
      new MockPlatformEmailAdapter(),
    );

    await processor.process({
      data: { tenantId: 't1', notificationId: 'n2' },
    } as never);

    expect(whatsapp.sent).toHaveLength(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SENT' }),
      }),
    );
  });
});
