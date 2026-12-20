import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCodes } from '@saas-fiscal/shared';

import { AiCircuitBreaker } from '../circuit-breaker';
import { AiGatewayService } from '../ai-gateway.service';
import { buildClassificationCacheHash } from '../cache-key';
import { stripPiiFromText } from '../pii-stripper';
import { MockAiProvider } from '../providers/mock.provider';
import { MemoryAiStore, seedOfficialCatalog } from '../test-fakes';
import { RagPipelineService } from './rag-pipeline.service';
import { ApiException } from '../../../common/errors/api.exception';

const TENANT = '22222222-2222-2222-2222-222222222222';
const CLIENT = '33333333-3333-3333-3333-333333333333';
const USER = '44444444-4444-4444-4444-444444444444';

const VALID = {
  chosenCst: '000',
  chosenCclasstrib: '000001',
  confidence: 91,
  legalBasisRef: 'LC 214/2025, Art. 343',
  explanationPtBr: 'Par oficial aplicável ao NCM.',
  needsManualReview: false,
};

describe('RAG pipeline — 9 cenários determinísticos', () => {
  const previousRedis = process.env.REDIS_URL;
  const previousBackoff = process.env.AI_RETRY_BACKOFF_MS;
  let store: MemoryAiStore;
  let breaker: AiCircuitBreaker;
  let gateway: AiGatewayService;
  let rag: RagPipelineService;
  let openai: MockAiProvider;
  let anthropic: MockAiProvider;
  let xai: MockAiProvider;

  beforeEach(() => {
    delete process.env.REDIS_URL;
    process.env.AI_RETRY_BACKOFF_MS = '0';
    store = new MemoryAiStore();
    seedOfficialCatalog(store);
    breaker = new AiCircuitBreaker();
    gateway = new AiGatewayService(
      store.prisma as never,
      store.cacheWrite as never,
      store.credits as never,
      breaker,
    );
    openai = new MockAiProvider('openai');
    anthropic = new MockAiProvider('anthropic');
    xai = new MockAiProvider('xai');
    gateway.setProvidersForTests({ openai, anthropic, xai }, 'mock');
    rag = new RagPipelineService(store.prisma as never, gateway);
  });

  afterEach(async () => {
    process.env.REDIS_URL = previousRedis;
    process.env.AI_RETRY_BACKOFF_MS = previousBackoff;
    await breaker.onModuleDestroy();
  });

  const classifyInput = {
    tenantId: TENANT,
    clientId: CLIENT,
    userId: USER,
    ncm: '22030000',
    cfop: '5102',
    xProd: 'Cerveja Pilsen',
    competence: '2026-01',
  };

  it('1) classificação válida nos candidatos + legalBasisRef', async () => {
    openai.queueResponses(JSON.stringify(VALID));
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('AI_SUGGESTED');
    expect(result.suggestion?.chosenCclasstrib).toBe('000001');
    expect(result.meta.disclaimer.length).toBeGreaterThan(20);
    expect(openai.recorded.length).toBe(1);
  });

  it('2) alucinação na 1ª tentativa + retry corretivo válido', async () => {
    openai.queueResponses(
      JSON.stringify({ ...VALID, chosenCclasstrib: '999999' }),
      JSON.stringify(VALID),
    );
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('AI_SUGGESTED');
    expect(result.llmCalls).toBeGreaterThanOrEqual(2);
    expect(openai.recorded.length).toBe(2);
  });

  it('3) duas alucinações → MANUAL_REVIEW', async () => {
    openai.queueResponses(
      JSON.stringify({ ...VALID, chosenCclasstrib: '999999' }),
      JSON.stringify({ ...VALID, chosenCst: '777' }),
    );
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('MANUAL_REVIEW');
    expect(result.suggestion).toBeNull();
    expect(openai.recorded.length).toBe(2);
  });

  it('4) legalBasisRef inválido / JSON inválido → retry / MANUAL_REVIEW', async () => {
    openai.queueResponses(
      'isto nao e json',
      JSON.stringify({ ...VALID, legalBasisRef: 'ARTIGO INVENTADO' }),
    );
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('MANUAL_REVIEW');
    expect(result.suggestion).toBeNull();
    expect(openai.recorded.length).toBe(2);
  });

  it('5) 0 candidatos → 0 chamadas LLM → MANUAL_REVIEW', async () => {
    seedOfficialCatalog(store, { includeNcm: false });
    const result = await rag.classify({ ...classifyInput, ncm: '99999999' });
    expect(result.status).toBe('MANUAL_REVIEW');
    expect(result.llmCalls).toBe(0);
    expect(result.credits).toBe(0);
    expect(openai.recorded).toHaveLength(0);
    expect(anthropic.recorded).toHaveLength(0);
    expect(xai.recorded).toHaveLength(0);
  });

  it('6) needsManualReview:true do modelo → MANUAL_REVIEW', async () => {
    openai.queueResponses(
      JSON.stringify({ ...VALID, needsManualReview: true }),
    );
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('MANUAL_REVIEW');
    expect(openai.recorded.length).toBe(1);
  });

  it('7) divergência de R$ nos casos 3/4 é bloqueada', async () => {
    openai.queueResponses(
      JSON.stringify({
        headline: 'Resumo',
        paragraphs: [
          'O risco total foi de R$ 10,00.',
          'Os demais totais permanecem os oficiais.',
        ],
        keyHighlights: ['Risco R$ 10,00'],
      }),
    );
    await expect(
      rag.executiveSummary({
        tenantId: TENANT,
        clientId: CLIENT,
        userId: USER,
        aggregates: { totalRiskBrl: '48250.90', competence: '2026-01' },
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.AI_VALUE_DIVERGENCE });

    openai.queueResponses(
      JSON.stringify({
        categorySummaryPtBr: 'O novo preço passou a R$ 1,00.',
        bulletPoints: ['CBS inalterada', 'IBS inalterada'],
      }),
    );
    await expect(
      rag.explainPricing({
        tenantId: TENANT,
        clientId: CLIENT,
        userId: USER,
        deterministicValues: {
          currentPriceBrl: '100.00',
          newPriceBrl: '95.19',
          variationPct: '-4.81',
        },
      }),
    ).rejects.toBeInstanceOf(ApiException);
  });

  it('8) fallback multi-provedor + circuit breaker', async () => {
    openai.alwaysFail = true;
    anthropic.alwaysFail = true;
    openai.queueResponses();
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('AI_SUGGESTED');
    expect(xai.recorded.length).toBeGreaterThan(0);

    for (let i = 0; i < 5; i += 1) {
      await breaker.recordFailure('openai');
    }
    expect(await breaker.isOpen('openai')).toBe(true);
  });

  it('9) PII é mascarada antes do provedor', async () => {
    openai.queueResponses(JSON.stringify(VALID));
    await rag.classify({
      ...classifyInput,
      xProd:
        'Cerveja ACME Comercio LTDA CNPJ 12.345.678/0001-90 CPF 123.456.789-00 fiscal@acme.com.br (11) 98888-7777 chave 35260112345678000195550010000000011000000001 Rua das Flores 100',
      piiContext: {
        companyNames: ['ACME Comercio LTDA'],
        addresses: ['Rua das Flores 100'],
      },
    });
    const prompt = openai.lastPrompt?.userPrompt ?? '';
    expect(prompt).not.toContain('12.345.678/0001-90');
    expect(prompt).not.toContain('123.456.789-00');
    expect(prompt).not.toContain('fiscal@acme.com.br');
    expect(prompt).not.toContain('98888-7777');
    expect(prompt).not.toContain(
      '35260112345678000195550010000000011000000001',
    );
    expect(prompt).not.toContain('ACME Comercio LTDA');

    const cached = [...store.cache.values()];
    expect(cached.length).toBeGreaterThan(0);
    for (const row of cached) {
      const serialized = `${row.normalizedDescription} ${JSON.stringify(row.responseJson)}`;
      expect(serialized).not.toContain('12.345.678/0001-90');
      expect(serialized).not.toContain('123.456.789-00');
      expect(serialized).not.toContain('fiscal@acme.com.br');
      expect(serialized).not.toContain('98888-7777');
      expect(serialized).not.toContain(
        '35260112345678000195550010000000011000000001',
      );
      expect(serialized).not.toContain('ACME Comercio LTDA');
      expect(serialized).not.toContain('Rua das Flores 100');
    }
  });

  it('não grava PII em normalizedDescription nem responseJson do cache global', async () => {
    openai.queueResponses(
      JSON.stringify({
        ...VALID,
        explanationPtBr:
          'Classificar ACME Comercio LTDA CNPJ 12.345.678/0001-90 email fiscal@acme.com.br',
      }),
    );
    await rag.classify({
      ...classifyInput,
      xProd:
        'Cerveja ACME Comercio LTDA CNPJ 12.345.678/0001-90 CPF 123.456.789-00 fiscal@acme.com.br',
      piiContext: {
        companyNames: ['ACME Comercio LTDA'],
      },
    });
    const cached = [...store.cache.values()];
    expect(cached).toHaveLength(1);
    const row = cached[0];
    expect(row).toBeDefined();
    const serialized = `${row?.normalizedDescription} ${JSON.stringify(row?.responseJson)}`;
    expect(serialized).not.toContain('12.345.678/0001-90');
    expect(serialized).not.toContain('123.456.789-00');
    expect(serialized).not.toContain('fiscal@acme.com.br');
    expect(serialized).not.toContain('ACME Comercio LTDA');
    const rawXProd =
      'Cerveja ACME Comercio LTDA CNPJ 12.345.678/0001-90 CPF 123.456.789-00 fiscal@acme.com.br';
    const piiContext = { companyNames: ['ACME Comercio LTDA'] };
    const safeHash = buildClassificationCacheHash({
      ncm: classifyInput.ncm,
      xProd: stripPiiFromText(rawXProd, piiContext),
      cfop: classifyInput.cfop,
      fiscalRuleVersionId: store.activeVersion.id,
    });
    const rawHash = buildClassificationCacheHash({
      ncm: classifyInput.ncm,
      xProd: rawXProd,
      cfop: classifyInput.cfop,
      fiscalRuleVersionId: store.activeVersion.id,
    });
    expect(row?.cacheHash).toBe(safeHash);
    expect(row?.cacheHash).not.toBe(rawHash);
  });

  it('B3: duas alucinações não devolvem códigos inventados', async () => {
    openai.queueResponses(
      JSON.stringify({
        ...VALID,
        chosenCst: '999',
        chosenCclasstrib: '999999',
        legalBasisRef: 'ARTIGO INVENTADO',
      }),
      JSON.stringify({
        ...VALID,
        chosenCst: '999',
        chosenCclasstrib: '999999',
        legalBasisRef: 'OUTRO ARTIGO INVENTADO',
      }),
    );
    const result = await rag.classify(classifyInput);
    expect(result.status).toBe('MANUAL_REVIEW');
    expect(result.suggestion).toBeNull();
  });
});
