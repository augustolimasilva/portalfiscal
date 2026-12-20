import { Injectable } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import type { AiProviderName } from './ai.types';

const PROVIDER_ENUM: Record<AiProviderName, 'OPENAI' | 'ANTHROPIC' | 'XAI'> = {
  openai: 'OPENAI',
  anthropic: 'ANTHROPIC',
  xai: 'XAI',
};

/**
 * Escritas em `ai_classification_cache` (tabela de plataforma, app_user só SELECT).
 * Não injetar este serviço em controllers `/api/*`.
 */
@Injectable()
export class AiCachePlatformService {
  constructor(private readonly platformPrisma: PlatformPrismaService) {}

  async upsertClassification(input: {
    cacheHash: string;
    ncm: string;
    normalizedDescription: string;
    cfop: string;
    fiscalRuleVersionId: string;
    responseJson: Prisma.InputJsonValue;
    provider: AiProviderName;
    model: string;
  }): Promise<void> {
    await this.platformPrisma.aiClassificationCache.upsert({
      where: { cacheHash: input.cacheHash },
      create: {
        cacheHash: input.cacheHash,
        ncm: input.ncm,
        normalizedDescription: input.normalizedDescription,
        cfop: input.cfop,
        fiscalRuleVersionId: input.fiscalRuleVersionId,
        responseJson: input.responseJson,
        provider: PROVIDER_ENUM[input.provider],
        model: input.model,
        hits: 1,
      },
      update: {
        responseJson: input.responseJson,
        provider: PROVIDER_ENUM[input.provider],
        model: input.model,
        lastHitAt: new Date(),
      },
    });
  }

  async recordHit(cacheHash: string): Promise<void> {
    await this.platformPrisma.aiClassificationCache.updateMany({
      where: { cacheHash },
      data: {
        hits: { increment: 1 },
        lastHitAt: new Date(),
      },
    });
  }
}
