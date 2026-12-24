/**
 * E-mail via provedor da plataforma (env), sem credencial por escritório.
 * Decisão de produto (#41 / #45): RESEND_API_KEY + EMAIL_FROM.
 */
export interface PlatformEmailAdapter {
  send(input: {
    to: string;
    subject: string;
    bodyText: string;
  }): Promise<{ providerMessageId: string }>;
}

export class MockPlatformEmailAdapter implements PlatformEmailAdapter {
  readonly sent: Array<Record<string, unknown>> = [];

  async send(input: {
    to: string;
    subject: string;
    bodyText: string;
  }): Promise<{ providerMessageId: string }> {
    const id = `mock-email-${Date.now()}`;
    this.sent.push({ ...input, providerMessageId: id });
    return { providerMessageId: id };
  }
}

export class ResendPlatformEmailAdapter implements PlatformEmailAdapter {
  constructor(
    private readonly config: { apiKey: string; from: string },
  ) {}

  async send(input: {
    to: string;
    subject: string;
    bodyText: string;
  }): Promise<{ providerMessageId: string }> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [input.to],
        subject: input.subject,
        text: input.bodyText,
      }),
    });
    if (!response.ok) {
      throw new Error(`Resend HTTP ${response.status}`);
    }
    const json = (await response.json()) as { id?: string };
    if (!json.id) throw new Error('Resend sem id');
    return { providerMessageId: json.id };
  }
}
