import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { LiveWhatsAppMetaAdapter } from './whatsapp-meta.adapter';

describe('LiveWhatsAppMetaAdapter.verifyWebhookSignature', () => {
  const appSecret = 'test-app-secret';
  const adapter = new LiveWhatsAppMetaAdapter({
    apiUrl: 'https://graph.facebook.com/v19.0',
    phoneNumberId: '123',
    accessToken: 'token',
    appSecret,
  });

  it('aceita assinatura válida com timingSafeEqual', () => {
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}', 'utf8');
    const digest = createHmac('sha256', appSecret).update(rawBody).digest('hex');
    expect(adapter.verifyWebhookSignature(rawBody, `sha256=${digest}`)).toBe(
      true,
    );
  });

  it('rejeita assinatura com tamanho diferente sem lançar', () => {
    const rawBody = Buffer.from('{"object":"whatsapp_business_account"}', 'utf8');
    expect(adapter.verifyWebhookSignature(rawBody, 'sha256=abc')).toBe(false);
  });

  it('rejeita assinatura inválida do mesmo tamanho', () => {
    const rawBody = Buffer.from('payload', 'utf8');
    const wrong =
      'sha256=' +
      createHmac('sha256', 'other-secret').update(rawBody).digest('hex');
    expect(adapter.verifyWebhookSignature(rawBody, wrong)).toBe(false);
  });
});
