import type {
  AiProviderName,
  StructuredLlmRequest,
  StructuredLlmResult,
} from '../ai.types';

export class AiProviderHttpError extends Error {
  constructor(
    readonly provider: AiProviderName,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiProviderHttpError';
  }
}

export async function postJson(input: {
  provider: AiProviderName;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const response = await fetch(input.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...input.headers,
      },
      body: JSON.stringify(input.body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new AiProviderHttpError(
        input.provider,
        `HTTP ${response.status} em ${input.provider}`,
        response.status,
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AiProviderHttpError(
        input.provider,
        `Resposta não-JSON de ${input.provider}`,
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof AiProviderHttpError) {
      throw error;
    }
    const message =
      error instanceof Error ? error.message : `Falha de rede em ${input.provider}`;
    throw new AiProviderHttpError(input.provider, message);
  } finally {
    clearTimeout(timer);
  }
}

export function clampTemperature(value: number | undefined): number {
  if (value === undefined || Number.isNaN(value)) {
    return 0.1;
  }
  return Math.min(0.1, Math.max(0, value));
}

export function zdrHeaders(): Record<string, string> {
  return {
    'X-Zero-Data-Retention': 'true',
    'X-No-Train': 'true',
    'X-Data-Retention': 'none',
  };
}

export function extractAssistantText(payload: unknown): {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
} {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Payload do provedor inválido');
  }
  const obj = payload as Record<string, unknown>;
  const model = typeof obj.model === 'string' ? obj.model : 'unknown';
  const usage =
    obj.usage && typeof obj.usage === 'object'
      ? (obj.usage as Record<string, unknown>)
      : {};
  const tokensIn = numberOrZero(
    usage.prompt_tokens ?? usage.input_tokens,
  );
  const tokensOut = numberOrZero(
    usage.completion_tokens ?? usage.output_tokens,
  );

  if (Array.isArray(obj.choices)) {
    const first = obj.choices[0];
    if (first && typeof first === 'object') {
      const message = (first as Record<string, unknown>).message;
      if (message && typeof message === 'object') {
        const content = (message as Record<string, unknown>).content;
        if (typeof content === 'string') {
          return { text: content, tokensIn, tokensOut, model };
        }
      }
    }
  }

  if (Array.isArray(obj.content)) {
    const texts = obj.content
      .map((block) => {
        if (block && typeof block === 'object') {
          const text = (block as Record<string, unknown>).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .filter((part) => part.length > 0);
    if (texts.length > 0) {
      return { text: texts.join('\n'), tokensIn, tokensOut, model };
    }
  }

  throw new Error('Não foi possível extrair texto da resposta do provedor');
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export type { StructuredLlmResult };
