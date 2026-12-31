import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import {
  adminCreatePlanRequestSchema,
  adminPatchPlanRequestSchema,
  ErrorCodes,
  type AdminCreatePlanRequest,
  type AdminPatchPlanRequest,
} from '@saas-fiscal/shared';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';

@Injectable()
export class AdminPlansService {
  constructor(private readonly platformPrisma: PlatformPrismaService) {}

  async list(includeInactive: boolean) {
    const plans = await this.platformPrisma.plan.findMany({
      where: includeInactive ? undefined : { active: true },
      orderBy: { priceCents: 'asc' },
      include: {
        _count: { select: { tenants: true } },
      },
    });

    return {
      data: plans.map((plan) => this.toPlanItem(plan)),
    };
  }

  async create(user: PlatformAuthContext, body: unknown) {
    const parsed = adminCreatePlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Dados do plano inválidos',
        HttpStatus.BAD_REQUEST,
        { issues: parsed.error.issues },
      );
    }
    const input: AdminCreatePlanRequest = parsed.data;

    return this.platformPrisma.$transaction(async (tx) => {
      const existing = await tx.plan.findUnique({
        where: { code: input.code },
      });
      if (existing) {
        throw new ApiException(
          ErrorCodes.PLAN_CODE_ALREADY_EXISTS,
          'Já existe um plano com este código',
          HttpStatus.CONFLICT,
          { code: input.code },
        );
      }

      const created = await tx.plan.create({
        data: {
          code: input.code,
          name: input.name,
          priceCents: input.priceCents,
          maxClients: input.maxClients,
          maxXmlsMonth: input.maxXmlsMonth,
          maxAiCredits: input.maxAiCredits,
          featuresJson: (input.featuresJson ?? {}) as Prisma.InputJsonValue,
          active: input.active ?? true,
        },
        include: { _count: { select: { tenants: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorType: 'PLATFORM_USER',
          actorId: user.userId,
          tenantId: null,
          action: 'PLAN_CREATED',
          targetType: 'plan',
          targetId: created.id,
          payloadJson: {
            before: null,
            after: this.toPlanItem(created),
          } as Prisma.InputJsonValue,
        },
      });

      return this.toPlanItem(created);
    });
  }

  async patch(user: PlatformAuthContext, planId: string, body: unknown) {
    const parsed = adminPatchPlanRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiException(
        ErrorCodes.VALIDATION_FAILED,
        'Dados do plano inválidos',
        HttpStatus.BAD_REQUEST,
        { issues: parsed.error.issues },
      );
    }
    const input: AdminPatchPlanRequest = parsed.data;

    return this.platformPrisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({
        where: { id: planId },
        include: { _count: { select: { tenants: true } } },
      });
      if (!plan) {
        throw new ApiException(
          ErrorCodes.PLAN_NOT_FOUND,
          'Plano não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      const before = this.toPlanItem(plan);
      const updated = await tx.plan.update({
        where: { id: planId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.priceCents !== undefined
            ? { priceCents: input.priceCents }
            : {}),
          ...(input.maxClients !== undefined
            ? { maxClients: input.maxClients }
            : {}),
          ...(input.maxXmlsMonth !== undefined
            ? { maxXmlsMonth: input.maxXmlsMonth }
            : {}),
          ...(input.maxAiCredits !== undefined
            ? { maxAiCredits: input.maxAiCredits }
            : {}),
          ...(input.featuresJson !== undefined
            ? { featuresJson: input.featuresJson as Prisma.InputJsonValue }
            : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        include: { _count: { select: { tenants: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorType: 'PLATFORM_USER',
          actorId: user.userId,
          tenantId: null,
          action: 'PLAN_UPDATED',
          targetType: 'plan',
          targetId: planId,
          payloadJson: {
            before,
            after: this.toPlanItem(updated),
          } as Prisma.InputJsonValue,
        },
      });

      return this.toPlanItem(updated);
    });
  }

  async setActive(
    user: PlatformAuthContext,
    planId: string,
    active: boolean,
  ) {
    return this.platformPrisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({
        where: { id: planId },
        include: { _count: { select: { tenants: true } } },
      });
      if (!plan) {
        throw new ApiException(
          ErrorCodes.PLAN_NOT_FOUND,
          'Plano não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }

      if (plan.active === active) {
        return this.toPlanItem(plan);
      }

      const before = this.toPlanItem(plan);
      const updated = await tx.plan.update({
        where: { id: planId },
        data: { active },
        include: { _count: { select: { tenants: true } } },
      });

      await tx.auditLog.create({
        data: {
          actorType: 'PLATFORM_USER',
          actorId: user.userId,
          tenantId: null,
          action: active ? 'PLAN_ACTIVATED' : 'PLAN_DEACTIVATED',
          targetType: 'plan',
          targetId: planId,
          payloadJson: {
            before,
            after: this.toPlanItem(updated),
          } as Prisma.InputJsonValue,
        },
      });

      return this.toPlanItem(updated);
    });
  }

  private toPlanItem(plan: {
    id: string;
    code: string;
    name: string;
    priceCents: number;
    maxClients: number;
    maxXmlsMonth: number;
    maxAiCredits: number;
    featuresJson: unknown;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
    _count: { tenants: number };
  }) {
    return {
      id: plan.id,
      code: plan.code,
      name: plan.name,
      priceCents: plan.priceCents,
      maxClients: plan.maxClients,
      maxXmlsMonth: plan.maxXmlsMonth,
      maxAiCredits: plan.maxAiCredits,
      featuresJson: plan.featuresJson,
      active: plan.active,
      tenantsCount: plan._count.tenants,
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
    };
  }
}
