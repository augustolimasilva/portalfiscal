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

export class OpenAiProvider implements AiProviderPort {
  readonly name = 'openai' as const;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async complete(request: StructuredLlmRequest): Promise<StructuredLlmResult> {
    const payload = await postJson({
      provider: this.name,
      url: 'https://api.openai.com/v1/chat/completions',
      timeoutMs: this.timeoutMs,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...zdrHeaders(),
      },
      body: {
        model: this.model,
        temperature: clampTemperature(request.temperature),
        store: false,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: request.systemPrompt },
          { role: 'user', content: request.userPrompt },
        ],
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
