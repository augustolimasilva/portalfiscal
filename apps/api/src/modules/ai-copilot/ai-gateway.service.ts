import { HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';

import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiCachePlatformService } from './ai-cache-platform.service';
import { AiCreditsService } from './ai-credits.service';
import {
  AI_FEATURE_CREDITS,
  type AiFeatureName,
  type AiProviderName,
  type AiProviderPort,
  type GatewayCallInput,
  type GatewayCallResult,
} from './ai.types';
import { buildClassificationCacheHash, normalizeText } from './cache-key';
import { AiCircuitBreaker } from './circuit-breaker';
import { stripPiiFromText, stripPiiFromUnknown } from './pii-stripper';
import { AnthropicProvider } from './providers/anthropic.provider';
import { MockAiProvider } from './providers/mock.provider';
import { OpenAiProvider } from './providers/openai.provider';
import { XaiProvider } from './providers/xai.provider';

function retryBackoffMs(): number {
  const raw = Number(process.env.AI_RETRY_BACKOFF_MS ?? 200);
  return Number.isFinite(raw) ? Math.max(0, raw) : 200;
}

export function resolveAiGatewayMode(): 'mock' | 'live' {
  const raw = (process.env.AI_GATEWAY_MODE ?? '').toLowerCase().trim();
  if (raw === 'mock') return 'mock';
  if (raw === 'live') return 'live';
  // Sem chaves externas e fora de produção: mock seguro (testes/CI/dev).
  if (process.env.NODE_ENV !== 'production') {
    const hasAnyKey = Boolean(
      process.env.OPENAI_API_KEY ||
        process.env.ANTHROPIC_API_KEY ||
        process.env.XAI_API_KEY,
    );
    if (!hasAnyKey) return 'mock';
  }
  return 'live';
}

export function assertAiMockAllowedInEnv(
  mode: string,
  nodeEnv: string | undefined,
): void {
  if (mode === 'mock' && nodeEnv === 'production') {
    throw new ApiException(
      ErrorCodes.AI_MOCK_FORBIDDEN_IN_PRODUCTION,
      'AI_GATEWAY_MODE=mock é proibido quando NODE_ENV=production',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}

@Injectable()
export class AiGatewayService implements OnModuleInit {
  private mode: 'mock' | 'live' = 'live';
  private providers = new Map<AiProviderName, AiProviderPort>();
  private mockProviders = new Map<AiProviderName, MockAiProvider>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheWrite: AiCachePlatformService,
    private readonly credits: AiCreditsService,
    private readonly circuit: AiCircuitBreaker,
  ) {}

  onModuleInit(): void {
    this.mode = resolveAiGatewayMode();
    assertAiMockAllowedInEnv(this.mode, process.env.NODE_ENV);
    this.providers.clear();
    this.mockProviders.clear();

    if (this.mode === 'mock') {
      for (const name of ['openai', 'anthropic', 'xai'] as const) {
        const mock = new MockAiProvider(name);
        this.mockProviders.set(name, mock);
        this.providers.set(name, mock);
      }
      return;
    }

    const timeoutMs = Number(process.env.AI_REQUEST_TIMEOUT_MS ?? 20_000);
    this.providers.set(
      'openai',
      new OpenAiProvider(
        requiredEnv('OPENAI_API_KEY'),
        process.env.OPENAI_MODEL ?? 'gpt-4.1-mini',
        timeoutMs,
      ),
    );
    this.providers.set(
      'anthropic',
      new AnthropicProvider(
        requiredEnv('ANTHROPIC_API_KEY'),
        process.env.ANTHROPIC_MODEL ?? 'claude-3-5-sonnet-latest',
        timeoutMs,
      ),
    );
    this.providers.set(
      'xai',
      new XaiProvider(
        requiredEnv('XAI_API_KEY'),
        process.env.XAI_MODEL ?? 'grok-3-mini',
        timeoutMs,
      ),
    );
  }

  getMode(): 'mock' | 'live' {
    return this.mode;
  }

  getMockProvider(name: AiProviderName): MockAiProvider | undefined {
    return this.mockProviders.get(name);
  }

  /** Exposto para testes unitários. */
  setProvidersForTests(
    providers: Partial<Record<AiProviderName, AiProviderPort>>,
    mode: 'mock' | 'live' = 'mock',
  ): void {
    this.mode = mode;
    this.providers.clear();
    this.mockProviders.clear();
    for (const [name, provider] of Object.entries(providers) as Array<
      [AiProviderName, AiProviderPort]
    >) {
      this.providers.set(name, provider);
      if (provider instanceof MockAiProvider) {
        this.mockProviders.set(name, provider);
      }
    }
  }

  async completeStructured<T>(
    input: GatewayCallInput<T>,
  ): Promise<GatewayCallResult<T>> {
    const started = Date.now();
    const sanitizedPayload = stripPiiFromUnknown(
      input.userPayload,
      input.piiContext,
    );
    const userPrompt = stripPiiFromText(
      JSON.stringify(sanitizedPayload),
      input.piiContext,
    );
    const systemPrompt = stripPiiFromText(input.systemPrompt, input.piiContext);

    if (input.cacheKeyParts && input.feature === 'CLASSIFY_CCLASSTRIB') {
      const cached = await this.readClassificationCache(input.tenantId, {
        ...input.cacheKeyParts,
        xProd: stripPiiFromText(input.cacheKeyParts.xProd, input.piiContext),
      });
      if (cached) {
        const parsed = input.schema.safeParse(cached.responseJson);
        if (parsed.success) {
          await this.cacheWrite.recordHit(cached.cacheHash);
          const latencyMs = Date.now() - started;
          await this.credits.debitAndLog({
            tenantId: input.tenantId,
            clientId: input.clientId,
            userId: input.userId,
            feature: input.feature,
            provider: cached.provider,
            model: cached.model,
            tokensIn: 0,
            tokensOut: 0,
            credits: 0,
            cacheHit: true,
            latencyMs,
          });
          return {
            data: parsed.data,
            cacheHit: true,
            llmCalls: 0,
            provider: cached.provider,
            model: cached.model,
            tokensIn: 0,
            tokensOut: 0,
            latencyMs,
            credits: 0,
            rawText: JSON.stringify(cached.responseJson),
          };
        }
      }
    }

    if (input.skipLlm) {
      const latencyMs = Date.now() - started;
      await this.credits.debitAndLog({
        tenantId: input.tenantId,
        clientId: input.clientId,
        userId: input.userId,
        feature: input.feature,
        provider: 'openai',
        model: input.skipReason ?? 'skipped',
        tokensIn: 0,
        tokensOut: 0,
        credits: 0,
        cacheHit: false,
        latencyMs,
      });
      return {
        data: null,
        cacheHit: false,
        llmCalls: 0,
        provider: 'openai',
        model: input.skipReason ?? 'skipped',
        tokensIn: 0,
        tokensOut: 0,
        latencyMs,
        credits: 0,
        rawText: null,
      };
    }

    const featureCredits = AI_FEATURE_CREDITS[input.feature];
    const reservationId = await this.credits.reserveCredits({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: input.feature,
      provider: 'openai',
      model: 'reserved',
      tokensIn: 0,
      tokensOut: 0,
      credits: featureCredits,
      cacheHit: false,
      latencyMs: 0,
    });

    let invocation: Awaited<ReturnType<AiGatewayService['invokeWithFallback']>>;
    try {
      invocation = await this.invokeWithFallback({
        feature: input.feature,
        systemPrompt,
        userPrompt,
        temperature: 0.1,
      });
    } catch (error) {
      await this.credits.refundReservation(input.tenantId, reservationId);
      throw error;
    }

    const parsedJson = parseJsonObject(invocation.rawText);
    const parsed = parsedJson.ok
      ? input.schema.safeParse(parsedJson.value)
      : { success: false as const };

    const latencyMs = Date.now() - started;
    await this.credits.settleReservation(input.tenantId, reservationId, {
      provider: invocation.provider,
      model: invocation.model,
      tokensIn: invocation.tokensIn,
      tokensOut: invocation.tokensOut,
      latencyMs,
    });

    return {
      data: parsed.success ? parsed.data : null,
      cacheHit: false,
      llmCalls: invocation.attempts,
      provider: invocation.provider,
      model: invocation.model,
      tokensIn: invocation.tokensIn,
      tokensOut: invocation.tokensOut,
      latencyMs,
      credits: featureCredits,
      rawText: invocation.rawText,
    };
  }

  /**
   * Retry corretivo: chama a LLM de novo sem debitar um segundo crédito.
   */
  async completeStructuredRetry<T>(
    input: GatewayCallInput<T>,
  ): Promise<GatewayCallResult<T>> {
    const started = Date.now();
    const sanitizedPayload = stripPiiFromUnknown(
      input.userPayload,
      input.piiContext,
    );
    const userPrompt = stripPiiFromText(
      JSON.stringify(sanitizedPayload),
      input.piiContext,
    );
    const systemPrompt = stripPiiFromText(input.systemPrompt, input.piiContext);
    const invocation = await this.invokeWithFallback({
      feature: input.feature,
      systemPrompt,
      userPrompt,
      temperature: 0.1,
    });
    const parsedJson = parseJsonObject(invocation.rawText);
    const parsed = parsedJson.ok
      ? input.schema.safeParse(parsedJson.value)
      : { success: false as const };
    const latencyMs = Date.now() - started;
    await this.credits.debitAndLog({
      tenantId: input.tenantId,
      clientId: input.clientId,
      userId: input.userId,
      feature: input.feature,
      provider: invocation.provider,
      model: invocation.model,
      tokensIn: invocation.tokensIn,
      tokensOut: invocation.tokensOut,
      credits: 0,
      cacheHit: false,
      latencyMs,
    });
    return {
      data: parsed.success ? parsed.data : null,
      cacheHit: false,
      llmCalls: invocation.attempts,
      provider: invocation.provider,
      model: invocation.model,
      tokensIn: invocation.tokensIn,
      tokensOut: invocation.tokensOut,
      latencyMs,
      credits: 0,
      rawText: invocation.rawText,
    };
  }

  async persistClassificationCache(input: {
    ncm: string;
    xProd: string;
    cfop: string;
    fiscalRuleVersionId: string;
    responseJson: unknown;
    provider: AiProviderName;
    model: string;
    piiContext?: GatewayCallInput<unknown>['piiContext'];
  }): Promise<void> {
    const safeXProd = stripPiiFromText(input.xProd, input.piiContext);
    const cacheHash = buildClassificationCacheHash({
      ...input,
      xProd: safeXProd,
    });
    const safeResponse = stripPiiFromUnknown(
      input.responseJson,
      input.piiContext,
    );
    await this.cacheWrite.upsertClassification({
      cacheHash,
      ncm: input.ncm,
      normalizedDescription: normalizeText(safeXProd),
      cfop: input.cfop,
      fiscalRuleVersionId: input.fiscalRuleVersionId,
      responseJson: safeResponse as Prisma.InputJsonValue,
      provider: input.provider,
      model: input.model,
    });
  }

  private async readClassificationCache(
    tenantId: string,
    parts: {
      ncm: string;
      xProd: string;
      cfop: string;
      fiscalRuleVersionId: string;
    },
  ): Promise<{
    cacheHash: string;
    responseJson: unknown;
    provider: AiProviderName;
    model: string;
  } | null> {
    const cacheHash = buildClassificationCacheHash(parts);
    const row = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.aiClassificationCache.findUnique({
        where: { cacheHash },
      });
    });
    if (!row) {
      return null;
    }
    return {
      cacheHash,
      responseJson: row.responseJson,
      provider: fromPrismaProvider(row.provider),
      model: row.model,
    };
  }

  private async invokeWithFallback(request: {
    feature: AiFeatureName;
    systemPrompt: string;
    userPrompt: string;
    temperature: number;
  }): Promise<{
    rawText: string;
    tokensIn: number;
    tokensOut: number;
    model: string;
    provider: AiProviderName;
    attempts: number;
  }> {
    const order = resolveProviderOrder();
    let attempts = 0;
    const errors: string[] = [];

    for (const name of order) {
      const provider = this.providers.get(name);
      if (!provider) {
        continue;
      }
      if (await this.circuit.isOpen(name)) {
        errors.push(`${name}:circuit_open`);
        continue;
      }

      for (let tryIndex = 0; tryIndex < 2; tryIndex += 1) {
        attempts += 1;
        try {
          const result = await provider.complete(request);
          await this.circuit.recordSuccess(name);
          return { ...result, attempts };
        } catch (error) {
          errors.push(
            `${name}:${error instanceof Error ? error.message : 'error'}`,
          );
          if (tryIndex === 0) {
            await sleep(retryBackoffMs());
          }
        }
      }
      await this.circuit.recordFailure(name);
    }

    throw new ApiException(
      ErrorCodes.AI_PROVIDER_UNAVAILABLE,
      'Nenhum provedor de IA disponível no momento',
      HttpStatus.SERVICE_UNAVAILABLE,
      { errors },
    );
  }
}

export function resolveProviderOrder(): AiProviderName[] {
  const primary = normalizeProvider(process.env.AI_PRIMARY_PROVIDER, 'openai');
  const fallback = normalizeProvider(
    process.env.AI_FALLBACK_PROVIDER,
    'anthropic',
  );
  const rest: AiProviderName[] = ['openai', 'anthropic', 'xai'];
  const order: AiProviderName[] = [primary];
  if (!order.includes(fallback)) {
    order.push(fallback);
  }
  for (const name of rest) {
    if (!order.includes(name)) {
      order.push(name);
    }
  }
  return order;
}

function normalizeProvider(
  raw: string | undefined,
  fallback: AiProviderName,
): AiProviderName {
  const value = (raw ?? fallback).toLowerCase().trim();
  if (value === 'openai' || value === 'anthropic' || value === 'xai') {
    return value;
  }
  return fallback;
}

function fromPrismaProvider(
  value: 'OPENAI' | 'ANTHROPIC' | 'XAI',
): AiProviderName {
  if (value === 'ANTHROPIC') return 'anthropic';
  if (value === 'XAI') return 'xai';
  return 'openai';
}

function parseJsonObject(
  raw: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new ApiException(
      ErrorCodes.AI_PROVIDER_UNAVAILABLE,
      `Variável ${name} ausente para o gateway de IA`,
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
  return value;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
