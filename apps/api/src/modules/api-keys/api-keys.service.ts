import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  ErrorCodes,
  type CreateApiKeyRequest,
  type ListApiKeysQuery,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_API_KEY_RATE_LIMIT_RPM,
  generateApiKeyMaterial,
} from './api-key-crypto';

@Injectable()
export class ApiKeysService {
  private readonly logger = new Logger(ApiKeysService.name);

  constructor(private readonly prisma: PrismaService) {}

  async list(user: TenantAuthContext, query: ListApiKeysQuery) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where = { tenantId: user.tenantId };
      const total = await tx.apiKey.count({ where });
      const rows = await tx.apiKey.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          rateLimitRpm: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });

      return {
        data: rows.map((row) => ({
          id: row.id,
          name: row.name,
          keyPrefix: row.keyPrefix,
          scopes: row.scopes,
          rateLimitRpm: row.rateLimitRpm,
          lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
          revokedAt: row.revokedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    });
  }

  async create(
    user: TenantAuthContext,
    body: CreateApiKeyRequest,
    metaInfo: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    // Até 3 tentativas em colisão rara de key_prefix.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const material = generateApiKeyMaterial();
      try {
        const created = await this.prisma.withTenant(
          user.tenantId,
          async (tx) => {
            const row = await tx.apiKey.create({
              data: {
                tenantId: user.tenantId,
                name: body.name,
                keyPrefix: material.keyPrefix,
                keyHash: material.keyHash,
                scopes: body.scopes,
                rateLimitRpm: DEFAULT_API_KEY_RATE_LIMIT_RPM,
                createdBy: user.userId,
              },
            });
            await tx.auditLog.create({
              data: {
                actorType: 'TENANT_USER',
                actorId: user.userId,
                tenantId: user.tenantId,
                action: 'API_KEY_CREATED',
                targetType: 'api_key',
                targetId: row.id,
                payloadJson: {
                  keyPrefix: row.keyPrefix,
                  scopes: row.scopes,
                  rateLimitRpm: row.rateLimitRpm,
                },
                ipAddress: metaInfo.ipAddress ?? null,
                userAgent: metaInfo.userAgent ?? null,
              },
            });
            return row;
          },
        );

        return {
          id: created.id,
          name: created.name,
          keyPrefix: created.keyPrefix,
          scopes: created.scopes,
          rateLimitRpm: created.rateLimitRpm,
          createdAt: created.createdAt.toISOString(),
          apiKey: material.apiKey,
        };
      } catch (error) {
        if (isUniqueViolation(error) && attempt < 2) {
          continue;
        }
        throw error;
      }
    }

    throw new ApiException(
      ErrorCodes.INTERNAL_ERROR,
      'Não foi possível gerar API Key única',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  async revoke(
    user: TenantAuthContext,
    apiKeyId: string,
    metaInfo: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<void> {
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.apiKey.findFirst({
        where: { id: apiKeyId, tenantId: user.tenantId },
        select: { id: true, revokedAt: true, keyPrefix: true },
      });
      if (!existing) {
        throw new ApiException(
          ErrorCodes.API_KEY_NOT_FOUND,
          'API Key não encontrada',
          HttpStatus.NOT_FOUND,
        );
      }
      // Já revogada: 204 idempotente, sem novo audit_logs (arquitetura 7.1).
      if (existing.revokedAt != null) {
        return;
      }
      await tx.apiKey.update({
        where: { id: existing.id },
        data: {
          revokedAt: new Date(),
          revokedBy: user.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorType: 'TENANT_USER',
          actorId: user.userId,
          tenantId: user.tenantId,
          action: 'API_KEY_REVOKED',
          targetType: 'api_key',
          targetId: existing.id,
          payloadJson: { keyPrefix: existing.keyPrefix },
          ipAddress: metaInfo.ipAddress ?? null,
          userAgent: metaInfo.userAgent ?? null,
        },
      });
    });
  }

  /**
   * Atualiza last_used_at no máximo 1x/minuto (CA-67.11).
   * Falhas são só logadas — não bloqueiam a resposta.
   */
  async touchLastUsed(tenantId: string, apiKeyId: string): Promise<void> {
    try {
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.$executeRaw`
          UPDATE api_keys
          SET last_used_at = NOW()
          WHERE id = CAST(${apiKeyId} AS uuid)
            AND tenant_id = CAST(${tenantId} AS uuid)
            AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')
        `;
      });
    } catch (error) {
      this.logger.warn(
        {
          apiKeyId,
          tenantId,
          err: error instanceof Error ? error.message : String(error),
        },
        'Falha ao atualizar last_used_at da API Key',
      );
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code;
  return code === 'P2002';
}
