import { AsyncLocalStorage } from 'node:async_hooks';

import { Prisma, PrismaClient } from '@prisma/client';

export type RlsContext = { mode: 'TENANT'; tenantId: string };

export type RlsTransactionStore = {
  tx: Prisma.TransactionClient;
  tenantId: string;
};

type ModelDelegate = Record<
  string,
  (operationArgs: unknown) => Promise<unknown>
>;

const txStorage = new AsyncLocalStorage<RlsTransactionStore>();

export function getActiveRlsTransaction(): RlsTransactionStore | undefined {
  return txStorage.getStore();
}

async function applyRlsConfig(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
}

function assertSameTenant(activeTenantId: string, requestedTenantId: string): void {
  if (activeTenantId !== requestedTenantId) {
    throw new Error(
      `RLS tenant mismatch: transação ativa pertence ao tenant ${activeTenantId}, mas foi solicitado ${requestedTenantId}`,
    );
  }
}

function resolveModelOperation(
  tx: Prisma.TransactionClient,
  model: string,
  operation: string,
): (operationArgs: unknown) => Promise<unknown> {
  const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
  const delegates = tx as unknown as Record<string, ModelDelegate | undefined>;
  const delegate = delegates[delegateName];
  const operationFn = delegate?.[operation];

  if (!operationFn) {
    throw new Error(`Operação Prisma não encontrada: ${model}.${operation}`);
  }

  return operationFn;
}

/**
 * Transação com contexto RLS (`SET LOCAL` via set_config(..., true)).
 * Propaga `{ tx, tenantId }` em AsyncLocalStorage para reuso aninhado e
 * rejeita misturar tenants distintos na mesma transação ativa.
 */
type InteractiveTransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

export async function withTenantTransaction<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: InteractiveTransactionOptions,
): Promise<T> {
  const active = txStorage.getStore();
  if (active) {
    assertSameTenant(active.tenantId, tenantId);
    return fn(active.tx);
  }

  return prisma.$transaction(async (tx) => {
    await applyRlsConfig(tx, tenantId);
    return txStorage.run({ tx, tenantId }, () => fn(tx));
  }, options);
}

/**
 * Client Prisma com isolamento RLS por conexão.
 *
 * - `$allModels.$allOperations` reaproveita a transação ativa (ALS) ou abre
 *   `withTenantTransaction` (set_config + query na mesma conexão).
 * - `$transaction` interativo aplica RLS e rejeita batch em array.
 * - Rejeita invocação de client RLS de outro tenant dentro de ALS ativo.
 *
 * O `tenantId` deve vir exclusivamente do contexto autenticado do backend
 * (JWT / sessão de impersonação), nunca de body/query/header arbitrário.
 */
export function createRlsPrismaClient(prisma: PrismaClient, ctx: RlsContext) {
  if (ctx.mode !== 'TENANT') {
    throw new Error('createRlsPrismaClient aceita apenas mode: "TENANT"');
  }

  const { tenantId } = ctx;

  return prisma.$extends({
    client: {
      async $transaction(
        arg: unknown,
        options?: InteractiveTransactionOptions,
      ): Promise<unknown> {
        if (Array.isArray(arg)) {
          return Promise.reject(
            new Error(
              'Batch $transaction([...]) não é suportado no client RLS. Use $transaction(async (tx) => ...).',
            ),
          );
        }

        if (typeof arg !== 'function') {
          return Promise.reject(
            new Error(
              'RLS $transaction exige callback interativo: $transaction(async (tx) => ...).',
            ),
          );
        }

        const callback = arg as (
          tx: Prisma.TransactionClient,
        ) => Promise<unknown>;

        return withTenantTransaction(
          prisma,
          tenantId,
          async (rawTx) => callback(rawTx),
          options,
        );
      },
    },
    query: {
      $allModels: {
        async $allOperations({ model, operation, args }) {
          const active = txStorage.getStore();
          if (active) {
            assertSameTenant(active.tenantId, tenantId);
            return resolveModelOperation(active.tx, model, operation)(args);
          }

          return withTenantTransaction(prisma, tenantId, async (tx) => {
            return resolveModelOperation(tx, model, operation)(args);
          });
        },
      },
    },
  });
}
