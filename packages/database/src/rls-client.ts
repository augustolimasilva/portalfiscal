import { Prisma, PrismaClient } from '@prisma/client';

export type RlsContext =
  | { mode: 'TENANT'; tenantId: string }
  | { mode: 'PLATFORM_ADMIN' };

type ModelDelegate = Record<
  string,
  (operationArgs: unknown) => Promise<unknown>
>;

async function applyRlsConfig(
  tx: Prisma.TransactionClient,
  ctx: RlsContext,
): Promise<void> {
  if (ctx.mode === 'PLATFORM_ADMIN') {
    await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'true', true)`;
    await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
    return;
  }

  await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'false', true)`;
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true)`;
}

/**
 * Client Prisma com isolamento RLS por conexão.
 * `set_config(..., true)` e a query rodam na mesma conexão dentro de
 * `$transaction(async (tx) => ...)`, evitando vazamento entre conexões do pool.
 *
 * O `tenantId` deve vir exclusivamente do contexto autenticado do backend
 * (JWT / sessão de impersonação), nunca de body/query/header arbitrário.
 */
export function createRlsPrismaClient(prisma: PrismaClient, ctx: RlsContext) {
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args }) {
          return prisma.$transaction(async (tx) => {
            await applyRlsConfig(tx, ctx);

            const delegateName =
              model.charAt(0).toLowerCase() + model.slice(1);
            const delegates = tx as unknown as Record<
              string,
              ModelDelegate | undefined
            >;
            const delegate = delegates[delegateName];
            const operationFn = delegate?.[operation];

            if (!operationFn) {
              throw new Error(
                `Operação Prisma não encontrada: ${model}.${operation}`,
              );
            }

            return operationFn(args);
          });
        },
      },
    },
  });
}

export async function withTenantTransaction<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await applyRlsConfig(tx, { mode: 'TENANT', tenantId });
    return fn(tx);
  });
}

export async function withPlatformAdminTransaction<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await applyRlsConfig(tx, { mode: 'PLATFORM_ADMIN' });
    return fn(tx);
  });
}
