import type {
  AiProviderName,
  AiProviderPort,
  StructuredLlmRequest,
  StructuredLlmResult,
} from '../ai.types';

export type MockAiRecordedPrompt = {
  provider: AiProviderName;
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
};

export type MockAiHandler = (
  request: StructuredLlmRequest,
  provider: AiProviderName,
) => string | Promise<string>;

/**
 * Adaptador mock inspecionável. Grava o último prompt enviado.
 * Nunca deve ser instanciado com NODE_ENV=production.
 */
export class MockAiProvider implements AiProviderPort {
  readonly recorded: MockAiRecordedPrompt[] = [];
  lastPrompt: MockAiRecordedPrompt | null = null;
  failNext = 0;
  alwaysFail = false;
  private handler: MockAiHandler | null = null;
  private queued: string[] = [];

  constructor(readonly name: AiProviderName) {}

  setHandler(handler: MockAiHandler | null): void {
    this.handler = handler;
  }

  queueResponses(...responses: string[]): void {
    this.queued.push(...responses);
  }

  reset(): void {
    this.recorded.length = 0;
    this.lastPrompt = null;
    this.failNext = 0;
    this.alwaysFail = false;
    this.handler = null;
    this.queued = [];
  }

  async complete(request: StructuredLlmRequest): Promise<StructuredLlmResult> {
    const temperature = request.temperature ?? 0.1;
    const record: MockAiRecordedPrompt = {
      provider: this.name,
      systemPrompt: request.systemPrompt,
      userPrompt: request.userPrompt,
      temperature,
    };
    this.recorded.push(record);
    this.lastPrompt = record;

    if (this.alwaysFail || this.failNext > 0) {
      if (this.failNext > 0) {
        this.failNext -= 1;
      }
      throw new Error(`mock provider ${this.name} forced failure`);
    }

    const queued = this.queued.shift();
    const rawText =
      queued ??
      (this.handler
        ? await this.handler(request, this.name)
        : defaultMockResponse(request));

    return {
      rawText,
      tokensIn: 32,
      tokensOut: 48,
      model: `mock-${this.name}`,
      provider: this.name,
    };
  }
}

function defaultMockResponse(request: StructuredLlmRequest): string {
  if (request.feature === 'CLASSIFY_CCLASSTRIB') {
    return JSON.stringify({
      chosenCst: '000',
      chosenCclasstrib: '000001',
      confidence: 92,
      legalBasisRef: 'LC 214/2025, Art. 343',
      explanationPtBr: 'Classificação padrão IBS/CBS para o NCM informado.',
      needsManualReview: false,
    });
  }
  if (request.feature === 'EXPLAIN_FINDING') {
    return JSON.stringify({
      plainExplanationPtBr:
        'O motor oficial identificou divergência entre o valor declarado e o recálculo.',
      actionChecklist: [
        'Conferir CST e cClassTrib do item',
        'Reemitir a nota com os valores recalculados',
      ],
      whatsappDraftPtBr:
        'Identificamos divergência fiscal nesta NF. Pode conferir CST/cClassTrib e reenviar?',
      emailSubjectPtBr: 'Divergência fiscal IBS/CBS — solicitação de correção',
    });
  }
  if (request.feature === 'REPORT_EXECUTIVE_SUMMARY') {
    return JSON.stringify({
      headline: 'Resumo executivo da competência',
      paragraphs: [
        'Os agregados oficiais da competência foram consolidados sem alteração numérica.',
        'Os destaques abaixo reproduzem exclusivamente os totais já calculados.',
      ],
      keyHighlights: ['Totais conferidos com o motor RTC'],
    });
  }
  return JSON.stringify({
    categorySummaryPtBr:
      'A transição do tributo por dentro para por fora altera a composição do preço final.',
    bulletPoints: [
      'Os valores em R$ e % usados abaixo vieram do simulador determinístico.',
      'A margem líquida alvo permanece a calculada pelo motor.',
    ],
  });
}
