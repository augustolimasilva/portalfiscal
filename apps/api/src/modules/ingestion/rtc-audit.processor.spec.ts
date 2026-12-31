import { ErrorCodes } from '@saas-fiscal/shared';
import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RtcAuditProcessor } from './rtc-audit.processor';

describe('RtcAuditProcessor TenantAccess (#72)', () => {
  const tenantFindUnique = vi.fn();
  const subscriptionFindFirst = vi.fn();
  const fiscalRuleFindFirst = vi.fn();
  const invoiceFindFirst = vi.fn();
  const invoiceUpdate = vi.fn();
  const invoiceItemUpdate = vi.fn();
  const fiscalFindingDeleteMany = vi.fn();
  const fiscalFindingCreate = vi.fn();
  const xmlBatchFindFirst = vi.fn();
  const xmlBatchUpdate = vi.fn();
  const invoiceFindMany = vi.fn();

  const withTenant = vi.fn(
    async (_tenantId: string, fn: (tx: unknown) => unknown) =>
      fn({
        tenant: { findUnique: tenantFindUnique },
        subscription: { findFirst: subscriptionFindFirst },
        fiscalRuleVersion: { findFirst: fiscalRuleFindFirst },
        invoice: {
          findFirst: invoiceFindFirst,
          findMany: invoiceFindMany,
          update: invoiceUpdate,
        },
        invoiceItem: { update: invoiceItemUpdate },
        fiscalFinding: {
          deleteMany: fiscalFindingDeleteMany,
          create: fiscalFindingCreate,
        },
        xmlBatch: { findFirst: xmlBatchFindFirst, update: xmlBatchUpdate },
      }),
  );

  const prisma = { withTenant };
  const engine = { auditInvoice: vi.fn() };
  const storage = { getObject: vi.fn() };
  const progress = { publish: vi.fn() };

  let processor: RtcAuditProcessor;

  const baseJob = {
    tenantId: 't1',
    batchId: 'b1',
    clientId: 'c1',
    invoiceId: 'inv1',
    competence: '2026-12',
    taxRegime: 'LUCRO_PRESUMIDO',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    tenantFindUnique.mockResolvedValue({
      status: 'ACTIVE',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue(null);
    fiscalRuleFindFirst.mockResolvedValue({
      id: 'frv1',
      rtcRegularVersion: '1.0.0',
    });
    invoiceFindFirst.mockResolvedValue(null);
    progress.publish.mockResolvedValue(undefined);
    processor = new RtcAuditProcessor(
      prisma as never,
      engine as never,
      storage as never,
      progress as never,
    );
  });

  it('ACTIVE — invoice ausente encerra sem auditInvoice', async () => {
    await processor.process({ data: baseJob } as never);
    expect(engine.auditInvoice).not.toHaveBeenCalled();
    expect(tenantFindUnique).toHaveBeenCalled();
  });

  it.each([
    {
      label: 'PAST_DUE',
      status: 'PAST_DUE' as const,
      trialEndsAt: null as Date | null,
      periodEnd: null as Date | null,
      code: ErrorCodes.TENANT_PAST_DUE,
    },
    {
      label: 'trial vencido',
      status: 'TRIAL' as const,
      trialEndsAt: new Date(Date.now() - 60_000),
      periodEnd: null,
      code: ErrorCodes.TENANT_PAST_DUE,
    },
    {
      label: 'SUSPENDED',
      status: 'SUSPENDED' as const,
      trialEndsAt: null,
      periodEnd: null,
      code: ErrorCodes.TENANT_ACCESS_DENIED,
    },
    {
      label: 'CANCELED após período',
      status: 'CANCELED' as const,
      trialEndsAt: null,
      periodEnd: new Date(Date.now() - 60_000),
      code: ErrorCodes.TENANT_ACCESS_DENIED,
    },
  ])(
    '#72 TenantAccess — $label → FAILED $code, sem achados, sem tocar cota',
    async ({ status, trialEndsAt, periodEnd, code }) => {
      tenantFindUnique.mockResolvedValue({ status, trialEndsAt });
      subscriptionFindFirst.mockResolvedValue(
        periodEnd ? { currentPeriodEnd: periodEnd } : null,
      );
      xmlBatchFindFirst.mockResolvedValue({
        id: 'b1',
        processedFiles: 0,
        totalFiles: 2,
        failedFiles: 0,
      });

      await expect(
        processor.process({ data: baseJob } as never),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof UnrecoverableError && err.message === code,
      );

      expect(engine.auditInvoice).not.toHaveBeenCalled();
      expect(storage.getObject).not.toHaveBeenCalled();
      expect(fiscalFindingCreate).not.toHaveBeenCalled();
      expect(invoiceUpdate).not.toHaveBeenCalled();
      expect(xmlBatchUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'FAILED',
            errorSummary: code,
          }),
        }),
      );
      // rtc-audit não reserva cota: totalFiles do lote permanece (não zera).
      expect(xmlBatchUpdate).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ totalFiles: 0 }),
        }),
      );
      expect(progress.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'FAILED',
          totalFiles: 2,
        }),
      );
    },
  );

  it('#72 TenantAccess — CANCELED dentro do período segue (invoice null)', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'CANCELED',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue({
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });

    await processor.process({ data: baseJob } as never);
    expect(fiscalRuleFindFirst).toHaveBeenCalled();
    expect(engine.auditInvoice).not.toHaveBeenCalled();
  });

  it('#70 adminReprocess ignora PAST_DUE e segue até invoice', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'PAST_DUE',
      trialEndsAt: null,
    });

    await processor.process({
      data: { ...baseJob, adminReprocess: true },
    } as never);

    expect(tenantFindUnique).not.toHaveBeenCalled();
    expect(fiscalRuleFindFirst).toHaveBeenCalled();
    expect(engine.auditInvoice).not.toHaveBeenCalled();
  });
});
