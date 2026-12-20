import type { Prisma } from '@saas-fiscal/database';

import type { UsageLogInput } from './ai-credits.service';

export type MemoryCacheRow = {
  cacheHash: string;
  ncm: string;
  normalizedDescription: string;
  cfop: string;
  fiscalRuleVersionId: string;
  responseJson: unknown;
  provider: 'OPENAI' | 'ANTHROPIC' | 'XAI';
  model: string;
  hits: number;
};

export class MemoryAiStore {
  cache = new Map<string, MemoryCacheRow>();
  usage: UsageLogInput[] = [];
  reservations = new Map<string, number>();
  creditsUsed = 0;
  maxAiCredits = 100;
  catalogRows: Array<{
    tableKind: string;
    code: string;
    parentCode: string | null;
    description: string;
    legalBasisRef: string | null;
    legalBasisText: string | null;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    fiscalRuleVersionId: string;
  }> = [];
  activeVersion = {
    id: '11111111-1111-1111-1111-111111111111',
    rtcRegularVersion: 'mock-1.0.0',
    cclasstribDate: new Date('2026-01-01T00:00:00.000Z'),
    siscomexNcmDate: new Date('2026-01-01T00:00:00.000Z'),
    isActive: true,
    deployedAt: new Date('2026-01-02T00:00:00.000Z'),
  };

  prisma = {
    withTenant: async <T>(
      _tenantId: string,
      fn: (tx: Prisma.TransactionClient) => Promise<T>,
    ): Promise<T> => fn(this.tx as unknown as Prisma.TransactionClient),
  };

  credits = {
    debitAndLog: async (input: UsageLogInput): Promise<void> => {
      await this.credits.reserveCredits(input);
    },
    reserveCredits: async (input: UsageLogInput): Promise<string> => {
      if (input.credits > 0 && this.creditsUsed + input.credits > this.maxAiCredits) {
        const { ApiException } = await import('../../common/errors/api.exception');
        const { ErrorCodes } = await import('@saas-fiscal/shared');
        const { HttpStatus } = await import('@nestjs/common');
        throw new ApiException(
          ErrorCodes.AI_CREDITS_INSUFFICIENT,
          'Créditos de IA insuficientes para esta operação',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      this.creditsUsed += input.credits;
      this.usage.push(input);
      const id = `log-${this.usage.length}`;
      this.reservations.set(id, input.credits);
      return id;
    },
    settleReservation: async (
      _tenantId: string,
      logId: string,
      patch: {
        provider: UsageLogInput['provider'];
        model: string;
        tokensIn: number;
        tokensOut: number;
        latencyMs: number;
      },
    ): Promise<void> => {
      const reserved = this.reservations.get(logId);
      const last = this.usage.at(-1);
      if (last && reserved !== undefined) {
        last.provider = patch.provider;
        last.model = patch.model;
        last.tokensIn = patch.tokensIn;
        last.tokensOut = patch.tokensOut;
        last.latencyMs = patch.latencyMs;
      }
    },
    refundReservation: async (_tenantId: string, logId: string): Promise<void> => {
      const reserved = this.reservations.get(logId) ?? 0;
      this.creditsUsed = Math.max(0, this.creditsUsed - reserved);
      this.reservations.delete(logId);
      const last = this.usage.at(-1);
      if (last) {
        last.credits = 0;
      }
    },
    assertHasCredits: async (_tenantId: string, credits: number): Promise<void> => {
      if (credits > 0 && this.creditsUsed + credits > this.maxAiCredits) {
        const { ApiException } = await import('../../common/errors/api.exception');
        const { ErrorCodes } = await import('@saas-fiscal/shared');
        const { HttpStatus } = await import('@nestjs/common');
        throw new ApiException(
          ErrorCodes.AI_CREDITS_INSUFFICIENT,
          'Créditos de IA insuficientes para esta operação',
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
    },
  };

  cacheWrite = {
    upsertClassification: async (input: {
      cacheHash: string;
      ncm: string;
      normalizedDescription: string;
      cfop: string;
      fiscalRuleVersionId: string;
      responseJson: unknown;
      provider: 'openai' | 'anthropic' | 'xai';
      model: string;
    }): Promise<void> => {
      this.cache.set(input.cacheHash, {
        cacheHash: input.cacheHash,
        ncm: input.ncm,
        normalizedDescription: input.normalizedDescription,
        cfop: input.cfop,
        fiscalRuleVersionId: input.fiscalRuleVersionId,
        responseJson: input.responseJson,
        provider:
          input.provider === 'anthropic'
            ? 'ANTHROPIC'
            : input.provider === 'xai'
              ? 'XAI'
              : 'OPENAI',
        model: input.model,
        hits: 1,
      });
    },
    recordHit: async (cacheHash: string): Promise<void> => {
      const row = this.cache.get(cacheHash);
      if (row) {
        row.hits += 1;
      }
    },
  };

  private tx = {
    aiClassificationCache: {
      findUnique: async ({
        where,
      }: {
        where: { cacheHash: string };
      }) => this.cache.get(where.cacheHash) ?? null,
    },
    fiscalRuleVersion: {
      findFirst: async () => this.activeVersion,
    },
    fiscalCatalogTable: {
      findMany: async () => this.catalogRows,
    },
  };
}

export function seedOfficialCatalog(
  store: MemoryAiStore,
  options?: { includeNcm?: boolean },
): void {
  const versionId = store.activeVersion.id;
  const from = new Date('2026-01-01T00:00:00.000Z');
  store.catalogRows = [];
  if (options?.includeNcm !== false) {
    store.catalogRows.push({
      tableKind: 'NCM',
      code: '22030000',
      parentCode: null,
      description: 'Cervejas de malte',
      legalBasisRef: 'LC 214/2025',
      legalBasisText: null,
      effectiveFrom: from,
      effectiveTo: null,
      fiscalRuleVersionId: versionId,
    });
  }
  store.catalogRows.push(
    {
      tableKind: 'CST',
      code: '000',
      parentCode: null,
      description: 'Tributação integral',
      legalBasisRef: 'NT 2025.002-RTC',
      legalBasisText: null,
      effectiveFrom: from,
      effectiveTo: null,
      fiscalRuleVersionId: versionId,
    },
    {
      tableKind: 'CCLASSTRIB',
      code: '000001',
      parentCode: '000',
      description: 'Situação tributária padrão IBS/CBS',
      legalBasisRef: 'LC 214/2025, Art. 343',
      legalBasisText: null,
      effectiveFrom: from,
      effectiveTo: null,
      fiscalRuleVersionId: versionId,
    },
    {
      tableKind: 'LEGAL_BASIS',
      code: 'LC214-343',
      parentCode: null,
      description: 'Alíquotas CBS/IBS',
      legalBasisRef: 'LC 214/2025, Art. 343',
      legalBasisText: 'LC 214/2025, Art. 343',
      effectiveFrom: from,
      effectiveTo: null,
      fiscalRuleVersionId: versionId,
    },
  );
}
