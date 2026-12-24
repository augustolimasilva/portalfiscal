import { createHmac, timingSafeEqual } from 'node:crypto';

export interface WhatsAppMetaAdapter {
  sendApprovedTemplate(input: {
    phoneNumberE164: string;
    templateName: string;
    languageCode: 'pt_BR';
    bodyVariables: string[];
  }): Promise<{ providerMessageId: string }>;
  verifyWebhookSignature(rawBody: Buffer, xHubSignature256: string): boolean;
}

export class MockWhatsAppMetaAdapter implements WhatsAppMetaAdapter {
  readonly sent: Array<Record<string, unknown>> = [];

  async sendApprovedTemplate(input: {
    phoneNumberE164: string;
    templateName: string;
    languageCode: 'pt_BR';
    bodyVariables: string[];
  }): Promise<{ providerMessageId: string }> {
    const id = `mock-wa-${Date.now()}`;
    this.sent.push({ ...input, providerMessageId: id });
    return { providerMessageId: id };
  }

  verifyWebhookSignature(): boolean {
    return true;
  }
}

/**
 * Adapter live (Meta Cloud API). Usado somente quando WHATSAPP_ADAPTER_MODE=live.
 * Credenciais vêm de integration_credentials (WHATSAPP_META) ou env de fallback.
 */
export class LiveWhatsAppMetaAdapter implements WhatsAppMetaAdapter {
  constructor(
    private readonly config: {
      apiUrl: string;
      phoneNumberId: string;
      accessToken: string;
      appSecret?: string;
    },
  ) {}

  async sendApprovedTemplate(input: {
    phoneNumberE164: string;
    templateName: string;
    languageCode: 'pt_BR';
    bodyVariables: string[];
  }): Promise<{ providerMessageId: string }> {
    const url = `${this.config.apiUrl.replace(/\/$/, '')}/${this.config.phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: input.phoneNumberE164.replace(/\D/g, ''),
        type: 'template',
        template: {
          name: input.templateName,
          language: { code: input.languageCode },
          components: [
            {
              type: 'body',
              parameters: input.bodyVariables.map((text) => ({
                type: 'text',
                text,
              })),
            },
          ],
        },
      }),
    });
    if (!response.ok) {
      throw new Error(`WhatsApp API HTTP ${response.status}`);
    }
    const json = (await response.json()) as {
      messages?: Array<{ id?: string }>;
    };
    const id = json.messages?.[0]?.id;
    if (!id) throw new Error('WhatsApp API sem message id');
    return { providerMessageId: id };
  }

  verifyWebhookSignature(
    rawBody: Buffer,
    xHubSignature256: string,
  ): boolean {
    if (!this.config.appSecret) return false;
    const expected =
      'sha256=' +
      createHmac('sha256', this.config.appSecret)
        .update(rawBody)
        .digest('hex');
    const provided = xHubSignature256 ?? '';
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }
    return timingSafeEqual(expectedBuf, providedBuf);
  }
}
