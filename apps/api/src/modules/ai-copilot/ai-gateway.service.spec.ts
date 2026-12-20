import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aiClassifyOutputSchema } from '@saas-fiscal/shared';

import { AiCircuitBreaker } from './circuit-breaker';
import {
  AiGatewayService,
  assertAiMockAllowedInEnv,
} from './ai-gateway.service';
import { MockAiProvider } from './providers/mock.provider';
import { MemoryAiStore } from './test-fakes';
import { ApiException } from '../../common/errors/api.exception';
import { ErrorCodes } from '@saas-fiscal/shared';

const TENANT = '22222222-2222-2222-2222-222222222222';

describe('AiGatewayService', () => {
  const previous = {
    redis: process.env.REDIS_URL,
    backoff: process.env.AI_RETRY_BACKOFF_MS,
    primary: process.env.AI_PRIMARY_PROVIDER,
    fallback: process.env.AI_FALLBACK_PROVIDER,
  };
  let store: MemoryAiStore;
  let breaker: AiCircuitBreaker;
  let gateway: AiGatewayService;
  let openai: MockAiProvider;
  let anthropic: MockAiProvider;
  let xai: MockAiProvider;

  beforeEach(() => {
    delete process.env.REDIS_URL;
    process.env.AI_RETRY_BACKOFF_MS = '0';
    process.env.AI_PRIMARY_PROVIDER = 'openai';
    process.env.AI_FALLBACK_PROVIDER = 'anthropic';
    store = new MemoryAiStore();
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
  });

  afterEach(async () => {
    process.env.REDIS_URL = previous.redis;
    process.env.AI_RETRY_BACKOFF_MS = previous.backoff;
    process.env.AI_PRIMARY_PROVIDER = previous.primary;
    process.env.AI_FALLBACK_PROVIDER = previous.fallback;
    await breaker.onModuleDestroy();
  });

  it('bloqueia mock em production', () => {
    expect(() => assertAiMockAllowedInEnv('mock', 'production')).toThrow(
      ApiException,
    );
    try {
      assertAiMockAllowedInEnv('mock', 'production');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe(
        ErrorCodes.AI_MOCK_FORBIDDEN_IN_PRODUCTION,
      );
    }
  });

  it('faz fallback openai → anthropic → xai', async () => {
    openai.alwaysFail = true;
    anthropic.alwaysFail = true;
    const result = await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: 'classifique',
      userPayload: { ncm: '22030000', xProd: 'Cerveja' },
    });
    expect(result.data?.chosenCclasstrib).toBe('000001');
    expect(result.provider).toBe('xai');
    expect(openai.recorded.length).toBeGreaterThan(0);
    expect(anthropic.recorded.length).toBeGreaterThan(0);
    expect(xai.recorded.length).toBeGreaterThan(0);
  });

  it('abre o circuito após 5 falhas e pula o provedor', async () => {
    openai.alwaysFail = true;
    for (let i = 0; i < 5; i += 1) {
      await gateway.completeStructured({
        tenantId: TENANT,
        feature: 'EXPLAIN_FINDING',
        schema: (await import('@saas-fiscal/shared')).aiExplainFindingOutputSchema,
        systemPrompt: 'explique',
        userPayload: { code: 'CBS_RATE_DIVERGENCE' },
      });
    }
    const openaiCalls = openai.recorded.length;
    await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'EXPLAIN_FINDING',
      schema: (await import('@saas-fiscal/shared')).aiExplainFindingOutputSchema,
      systemPrompt: 'explique',
      userPayload: { code: 'CBS_RATE_DIVERGENCE' },
    });
    expect(openai.recorded.length).toBe(openaiCalls);
    expect(await breaker.isOpen('openai')).toBe(true);
  });

  it('remove PII antes de enviar ao provedor mock', async () => {
    await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'EXPLAIN_FINDING',
      schema: (await import('@saas-fiscal/shared')).aiExplainFindingOutputSchema,
      systemPrompt: 'explique o achado',
      userPayload: {
        razaoSocial: 'ACME Comercio LTDA',
        cnpj: '12.345.678/0001-90',
        cpf: '123.456.789-00',
        email: 'fiscal@acme.com.br',
        phone: '(11) 98888-7777',
        accessKey44: '35260112345678000195550010000000011000000001',
        address: 'Rua das Flores 100',
      },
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
    expect(prompt).not.toContain('35260112345678000195550010000000011000000001');
    expect(prompt).not.toContain('ACME Comercio LTDA');
    expect(prompt).not.toContain('Rua das Flores 100');
  });

  it('cache hit não chama o provedor e debita 0 créditos', async () => {
    const parts = {
      ncm: '22030000',
      xProd: 'Cerveja Pilsen',
      cfop: '5102',
      fiscalRuleVersionId: store.activeVersion.id,
    };
    const first = await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: 'classifique',
      userPayload: parts,
      cacheKeyParts: parts,
    });
    expect(first.cacheHit).toBe(false);
    await gateway.persistClassificationCache({
      ...parts,
      responseJson: first.data,
      provider: first.provider,
      model: first.model,
    });
    const calls = openai.recorded.length;
    const second = await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: 'classifique',
      userPayload: parts,
      cacheKeyParts: parts,
    });
    expect(second.cacheHit).toBe(true);
    expect(second.credits).toBe(0);
    expect(openai.recorded.length).toBe(calls);
    expect(store.usage.at(-1)?.cacheHit).toBe(true);
    expect(store.usage.at(-1)?.credits).toBe(0);
  });

  it('B6: estorna crédito reservado quando todos os provedores falham', async () => {
    openai.alwaysFail = true;
    anthropic.alwaysFail = true;
    xai.alwaysFail = true;
    await expect(
      gateway.completeStructured({
        tenantId: TENANT,
        feature: 'CLASSIFY_CCLASSTRIB',
        schema: aiClassifyOutputSchema,
        systemPrompt: 'classifique',
        userPayload: { ncm: '22030000', xProd: 'Cerveja' },
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.AI_PROVIDER_UNAVAILABLE });
    expect(store.creditsUsed).toBe(0);
  });

  it('não chama LLM e não debita quando skipLlm', async () => {
    const result = await gateway.completeStructured({
      tenantId: TENANT,
      feature: 'CLASSIFY_CCLASSTRIB',
      schema: aiClassifyOutputSchema,
      systemPrompt: 'classifique',
      userPayload: { ncm: '00000000' },
      skipLlm: true,
      skipReason: 'no_candidates',
    });
    expect(result.llmCalls).toBe(0);
    expect(result.credits).toBe(0);
    expect(openai.recorded).toHaveLength(0);
  });
});
