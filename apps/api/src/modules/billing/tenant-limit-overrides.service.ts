import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import {
  ErrorCodes,
  setTenantLimitOverridesRequestSchema,
  type SetTenantLimitOverridesRequest,
  type TenantLimitOverrides,
} from '@saas-fiscal/shared';

import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { parseTenantLimitOverrides } from './plan-limits.service';

export type SetTenantLimitOverridesInput = {
  tenantId: string;
  platformUserId: string;
  body: unknown;
};

/**
 * Escrita de override de cotas no tenant (somente plataforma).
 * Não altera cobrança/assinatura no Asaas. Usado pela #70; testes da #69 cobrem o contrato.
 */
@Injectable()
export class TenantLimitOverridesService {
  constructor(private readonly platformPrisma: PlatformPrismaService) {}

  async setOverrides(input: SetTenantLimitOverridesInput): Promise<{
    before: TenantLimitOverrides | null;
    after: TenantLimitOverrides | null;
  }> {
    const parsed = setTenantLimitOverridesRequestSchema.safeParse(input.body);
    if (!parsed.success) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Dados de override inválidos',
        HttpStatus.BAD_REQUEST,
        { issues: parsed.error.issues },
      );
    }
    const body: SetTenantLimitOverridesRequest = parsed.data;

    return this.platformPrisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { id: true, limitOverridesJson: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const before = parseTenantLimitOverrides(tenant.limitOverridesJson);
      const after = body.limits;
      const removed = after == null;

      await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          limitOverridesJson:
            after == null ? Prisma.DbNull : after,
        },
      });

      await tx.auditLog.create({
        data: {
          actorType: 'PLATFORM_USER',
          actorId: input.platformUserId,
          tenantId: tenant.id,
          action: removed
            ? 'TENANT_LIMITS_OVERRIDE_REMOVED'
            : 'TENANT_LIMITS_OVERRIDDEN',
          targetType: 'tenant',
          targetId: tenant.id,
          payloadJson: {
            before,
            after,
            reason: body.reason,
          },
        },
      });

      return { before, after };
    });
  }
}
