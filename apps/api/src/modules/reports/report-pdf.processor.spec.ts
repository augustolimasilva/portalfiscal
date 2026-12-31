import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportPdfProcessor } from './report-pdf.processor';

describe('ReportPdfProcessor job validation (O3)', () => {
  const prisma = {
    withTenant: vi.fn(),
  };
  const storage = {
    putObject: vi.fn(),
  };

  let processor: ReportPdfProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new ReportPdfProcessor(prisma as never, storage as never);
  });

  it('lança UnrecoverableError quando tenantId está ausente', async () => {
    await expect(
      processor.process({
        data: {
          tenantId: '',
          reportId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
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
          tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          reportId: 'nao-uuid',
        },
      } as never),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    expect(prisma.withTenant).not.toHaveBeenCalled();
  });

  it('não altera dados quando tenantId válido não encontra o relatório', async () => {
    prisma.withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          report: {
            findFirst: vi.fn(async () => null),
          },
        }),
    );

    await processor.process({
      data: {
        tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        reportId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
    } as never);

    expect(storage.putObject).not.toHaveBeenCalled();
  });
});
