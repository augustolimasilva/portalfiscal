import { ErrorCodes } from '@saas-fiscal/shared';
import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportPdfProcessor } from './report-pdf.processor';

const TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REPORT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('ReportPdfProcessor job validation (O3) + TenantAccess (#72)', () => {
  const tenantFindUnique = vi.fn();
  const subscriptionFindFirst = vi.fn();
  const reportFindFirst = vi.fn();
  const reportUpdate = vi.fn();
  const prisma = {
    withTenant: vi.fn(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          tenant: { findUnique: tenantFindUnique },
          subscription: { findFirst: subscriptionFindFirst },
          report: { findFirst: reportFindFirst, update: reportUpdate },
        }),
    ),
  };
  const storage = {
    putObject: vi.fn(),
  };

  let processor: ReportPdfProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    tenantFindUnique.mockResolvedValue({
      status: 'ACTIVE',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue(null);
    reportFindFirst.mockResolvedValue(null);
    reportUpdate.mockResolvedValue({});
    processor = new ReportPdfProcessor(prisma as never, storage as never);
  });

  it('lança UnrecoverableError quando tenantId está ausente', async () => {
    await expect(
      processor.process({
        data: {
          tenantId: '',
          reportId: REPORT,
        },
      } as never),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    expect(prisma.withTenant).not.toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  it('lança UnrecoverableError quando reportId não é UUID', async () => {
    await expect(
      processor.process({
        data: {
          tenantId: TENANT,
          reportId: 'nao-uuid',
        },
      } as never),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    expect(prisma.withTenant).not.toHaveBeenCalled();
  });

  it('ACTIVE — relatório ausente não grava arquivo', async () => {
    reportFindFirst.mockResolvedValue(null);

    await processor.process({
      data: {
        tenantId: TENANT,
        reportId: REPORT,
      },
    } as never);

    expect(storage.putObject).not.toHaveBeenCalled();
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
    '#72 TenantAccess — $label → UnrecoverableError $code sem putObject',
    async ({ status, trialEndsAt, periodEnd, code }) => {
      tenantFindUnique.mockResolvedValue({ status, trialEndsAt });
      subscriptionFindFirst.mockResolvedValue(
        periodEnd ? { currentPeriodEnd: periodEnd } : null,
      );
      reportFindFirst.mockResolvedValue({
        metadataJson: {},
        deliveryStatus: 'QUEUED',
      });

      await expect(
        processor.process({
          data: { tenantId: TENANT, reportId: REPORT },
        } as never),
      ).rejects.toBeInstanceOf(UnrecoverableError);

      expect(storage.putObject).not.toHaveBeenCalled();
      // Enum sem FAILED: terminal = QUEUED + generationFailed/generationError.
      expect(reportUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            deliveryStatus: 'QUEUED',
            metadataJson: expect.objectContaining({
              generationError: code,
              generationFailed: true,
            }),
          }),
        }),
      );
    },
  );

  it('#72 TenantAccess — CANCELED dentro do período consulta o relatório', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'CANCELED',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue({
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    reportFindFirst.mockResolvedValue(null);

    await processor.process({
      data: { tenantId: TENANT, reportId: REPORT },
    } as never);

    expect(reportFindFirst).toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
  });
});
