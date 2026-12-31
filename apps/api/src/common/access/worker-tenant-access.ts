import { ErrorCodes } from '@saas-fiscal/shared';

import type { PrismaService } from '../prisma/prisma.service';
import {
  resolveTenantAccess,
  type TenantAccessLevel,
  type TenantStatusName,
} from './tenant-access.policy';

export type WorkerTenantAccessSnapshot = {
  status: TenantStatusName;
  trialEndsAt: Date | null;
  canceledPeriodEnd: Date | null;
};

export type WorkerTenantAccessDenied = {
  allow: false;
  accessLevel: Exclude<TenantAccessLevel, 'FULL'>;
  code:
    | typeof ErrorCodes.TENANT_PAST_DUE
    | typeof ErrorCodes.TENANT_ACCESS_DENIED;
};

export type WorkerTenantAccessAllowed = {
  allow: true;
  accessLevel: 'FULL';
};

export type WorkerTenantAccessDecision =
  | WorkerTenantAccessAllowed
  | WorkerTenantAccessDenied;

/**
 * Snapshot de acesso do tenant para workers BullMQ (espelha TenantAccessGuard).
 */
export async function loadWorkerTenantAccessSnapshot(
  prisma: PrismaService,
  tenantId: string,
): Promise<WorkerTenantAccessSnapshot | null> {
  return prisma.withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true, trialEndsAt: true },
    });
    if (!tenant) return null;
    const latestSub = await tx.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: { currentPeriodEnd: true },
    });
    return {
      status: tenant.status as TenantStatusName,
      trialEndsAt: tenant.trialEndsAt,
      canceledPeriodEnd: latestSub?.currentPeriodEnd ?? null,
    };
  });
}

/**
 * Workers de escrita (upload/IA/captura/relatório) exigem FULL —
 * mesma regra da borda HTTP (POST bloqueado em PAST_DUE / trial expirado).
 */
export function decideWorkerWriteAccess(
  snapshot: WorkerTenantAccessSnapshot,
  now: Date = new Date(),
): WorkerTenantAccessDecision {
  const accessLevel = resolveTenantAccess(snapshot, now);
  if (accessLevel === 'FULL') {
    return { allow: true, accessLevel };
  }
  return {
    allow: false,
    accessLevel,
    code:
      accessLevel === 'READ_ONLY'
        ? ErrorCodes.TENANT_PAST_DUE
        : ErrorCodes.TENANT_ACCESS_DENIED,
  };
}

/**
 * Reprocessamento do backoffice (#70): job marcado com `reprocessCount`
 * (AdminBatchesService). A rota `/api/admin/batches/:id/reprocess` não aplica
 * TenantAccessGuard — o worker espelha isso e não revalida o status do tenant.
 */
export function isAdminBatchReprocessJob(data: {
  reprocessCount?: number | null;
}): boolean {
  return typeof data.reprocessCount === 'number';
}
