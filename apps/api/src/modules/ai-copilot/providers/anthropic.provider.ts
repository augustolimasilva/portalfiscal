import type {
  AiProviderPort,
  StructuredLlmRequest,
  StructuredLlmResult,
} from '../ai.types';
import {
  clampTemperature,
  extractAssistantText,
  postJson,
  zdrHeaders,
} from './http-llm';

export class AnthropicProvider implements AiProviderPort {
  readonly name = 'anthropic' as const;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async complete(request: StructuredLlmRequest): Promise<StructuredLlmResult> {
    const payload = await postJson({
      provider: this.name,
      url: 'https://api.anthropic.com/v1/messages',
      timeoutMs: this.timeoutMs,
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        ...zdrHeaders(),
      },
      body: {
        model: this.model,
        max_tokens: 1024,
        temperature: clampTemperature(request.temperature),
        system: request.systemPrompt,
        messages: [{ role: 'user', content: request.userPrompt }],
      },
    });
    const extracted = extractAssistantText(payload);
    return {
      rawText: extracted.text,
      tokensIn: extracted.tokensIn,
      tokensOut: extracted.tokensOut,
      model: extracted.model || this.model,
      provider: this.name,
    };
  }
}
