import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCodes } from '@saas-fiscal/shared';

import { ApiException } from '../../common/errors/api.exception';
import type { CaptureProvider } from '../ingestion/adapters/xml-capture.adapter';
import { CaptureSyncProcessor } from './capture-sync.processor';

const PROVIDERS: CaptureProvider[] = [
  'SIEG',
  'QIVE',
  'FOCUS_NFE',
  'NUVEM_FISCAL',
];

describe('CaptureSyncProcessor (#53 origem real)', () => {
  const xmlBatchCreate = vi.fn();
  const captureJobUpdate = vi.fn();
  const credentialUpdate = vi.fn();
  const clientFindFirst = vi.fn();
  const credentialFindFirst = vi.fn();
  const tenantFindUnique = vi.fn();
  const subscriptionFindFirst = vi.fn();

  const prisma = {
    withTenant: vi.fn(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          tenant: { findUnique: tenantFindUnique },
          subscription: { findFirst: subscriptionFindFirst },
          integrationCredential: {
            findFirst: credentialFindFirst,
            update: credentialUpdate,
          },
          client: { findFirst: clientFindFirst },
          captureJob: { update: captureJobUpdate },
          xmlBatch: { create: xmlBatchCreate },
        }),
    ),
  };

  const crypto = {
    decrypt: vi.fn().mockReturnValue(JSON.stringify({ mockDocs: '1' })),
  };
  const storage = { putObject: vi.fn().mockResolvedValue(undefined) };
  const quotas = {
    reserveXmlQuota: vi.fn().mockResolvedValue({ used: 0, max: 1000 }),
  };
  const ingestQueue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }) };

  let processor: CaptureSyncProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    tenantFindUnique.mockResolvedValue({
      status: 'ACTIVE',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue(null);
    clientFindFirst.mockResolvedValue({ cnpj: '11222333000181' });
    captureJobUpdate.mockResolvedValue({});
    credentialUpdate.mockResolvedValue({});
    xmlBatchCreate.mockResolvedValue({});
    crypto.decrypt.mockReturnValue(JSON.stringify({ mockDocs: '1' }));
    storage.putObject.mockResolvedValue(undefined);
    quotas.reserveXmlQuota.mockResolvedValue({ used: 0, max: 1000 });
    ingestQueue.add.mockResolvedValue({ id: 'job-1' });
  });

  function buildProcessor(provider: CaptureProvider): CaptureSyncProcessor {
    const adapters = {
      get: vi.fn().mockReturnValue({
        provider,
        fetchSinceCursor: vi.fn().mockResolvedValue({
          documents: [
            {
              accessKey44: '12345678901234567890123456789012345678901234',
              docType: 'NFE',
              xmlUtf8: '<nfeSimulado/>',
              issuedAt: '2026-12-15T12:00:00.000Z',
            },
          ],
          nextNsu: '1',
          hasMore: false,
        }),
        testConnection: vi.fn(),
      }),
    };
    return new CaptureSyncProcessor(
      prisma as never,
      crypto as never,
      storage as never,
      adapters as never,
      quotas as never,
      ingestQueue as never,
    );
  }

  for (const provider of PROVIDERS) {
    it(`enfileira xml-ingest com origin=${provider} e container=ZIP; lote source=${provider}`, async () => {
      credentialFindFirst.mockResolvedValue({
        id: 'cred-1',
        tenantId: 't1',
        clientId: 'client-1',
        provider,
        active: true,
        credentialsEnc: 'enc',
        lastNsu: null,
      });

      processor = buildProcessor(provider);

      await processor.process({
        data: {
          tenantId: 't1',
          captureJobId: 'cap-1',
          credentialId: 'cred-1',
          clientId: 'client-1',
        },
      } as never);

      expect(xmlBatchCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: provider,
            tenantId: 't1',
            clientId: 'client-1',
          }),
        }),
      );

      expect(ingestQueue.add).toHaveBeenCalledWith(
        'ingest',
        expect.objectContaining({
          tenantId: 't1',
          clientId: 'client-1',
          container: 'ZIP',
          origin: provider,
          quotaReserved: true,
          captureJobId: 'cap-1',
        }),
        expect.any(Object),
      );

      const payload = ingestQueue.add.mock.calls[0]?.[1] as Record<
        string,
        unknown
      >;
      expect(payload).not.toHaveProperty('source');

      // Com lote pendente: captura fica RUNNING até o xml-ingest terminal (R3-B1).
      expect(captureJobUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'RUNNING',
            docsFound: 1,
            docsImported: 1,
            finishedAt: null,
          }),
        }),
      );
    });
  }

  it('R3-B1 — captura válida de 2 docs com limite 3 reserva cota e deixa job RUNNING', async () => {
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });
    quotas.reserveXmlQuota.mockResolvedValue({ used: 0, max: 3 });

    const adapters = {
      get: vi.fn().mockReturnValue({
        provider: 'SIEG',
        fetchSinceCursor: vi.fn().mockResolvedValue({
          documents: [
            {
              accessKey44: '12345678901234567890123456789012345678901234',
              docType: 'NFE',
              xmlUtf8: '<nfe1/>',
              issuedAt: '2026-12-15T12:00:00.000Z',
            },
            {
              accessKey44: '12345678901234567890123456789012345678901235',
              docType: 'NFE',
              xmlUtf8: '<nfe2/>',
              issuedAt: '2026-12-15T12:01:00.000Z',
            },
          ],
          nextNsu: '2',
          hasMore: false,
        }),
        testConnection: vi.fn(),
      }),
    };
    processor = new CaptureSyncProcessor(
      prisma as never,
      crypto as never,
      storage as never,
      adapters as never,
      quotas as never,
      ingestQueue as never,
    );

    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-2docs',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(quotas.reserveXmlQuota).toHaveBeenCalledWith(
      expect.anything(),
      't1',
      2,
    );
    expect(xmlBatchCreate).toHaveBeenCalledOnce();
    expect(ingestQueue.add).toHaveBeenCalledWith(
      'ingest',
      expect.objectContaining({
        quotaReserved: true,
        captureJobId: 'cap-2docs',
        origin: 'SIEG',
        container: 'ZIP',
      }),
      expect.any(Object),
    );
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'RUNNING',
          docsFound: 2,
          docsImported: 2,
          finishedAt: null,
        }),
      }),
    );
    // Ainda não COMPLETED — xml-ingest espelha o terminal do lote.
    const terminalStatuses = captureJobUpdate.mock.calls.map(
      (c) => (c[0] as { data: { status: string } }).data.status,
    );
    expect(terminalStatuses).not.toContain('COMPLETED');
    expect(terminalStatuses).not.toContain('FAILED');
  });

  it('R3-B1 — cota excedida na captura falha o job sem enfileirar ingest', async () => {
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });
    quotas.reserveXmlQuota.mockRejectedValue(
      new ApiException(
        ErrorCodes.TENANT_QUOTA_EXCEEDED,
        'Cota mensal de XMLs do plano atingida',
        402,
        { used: 3, requested: 2, maxXmlsMonth: 3 },
      ),
    );

    processor = buildProcessor('SIEG');
    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-quota',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(ingestQueue.add).not.toHaveBeenCalled();
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: ErrorCodes.TENANT_QUOTA_EXCEEDED,
        }),
      }),
    );
  });

  it.each(['PAST_DUE', 'SUSPENDED'] as const)(
    'R3-B2 — tenant %s encerra sem importar nem criar lote',
    async (status) => {
      tenantFindUnique.mockResolvedValue({
        status,
        trialEndsAt: null,
      });
      credentialFindFirst.mockResolvedValue({
        id: 'cred-1',
        tenantId: 't1',
        clientId: 'client-1',
        provider: 'SIEG',
        active: true,
        credentialsEnc: 'enc',
        lastNsu: null,
      });

      processor = buildProcessor('SIEG');
      await processor.process({
        data: {
          tenantId: 't1',
          captureJobId: 'cap-blocked',
          credentialId: 'cred-1',
          clientId: 'client-1',
        },
      } as never);

      expect(xmlBatchCreate).not.toHaveBeenCalled();
      expect(ingestQueue.add).not.toHaveBeenCalled();
      expect(storage.putObject).not.toHaveBeenCalled();
      expect(captureJobUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'FAILED',
            errorMessage:
              status === 'PAST_DUE'
                ? 'TENANT_PAST_DUE'
                : 'TENANT_ACCESS_DENIED',
          }),
        }),
      );
    },
  );

  it('R3-B2 — trial expirado encerra sem importar', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'TRIAL',
      trialEndsAt: new Date(Date.now() - 60_000),
    });
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });

    processor = buildProcessor('SIEG');
    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-trial',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(xmlBatchCreate).not.toHaveBeenCalled();
    expect(ingestQueue.add).not.toHaveBeenCalled();
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: 'TENANT_PAST_DUE',
        }),
      }),
    );
  });

  it('R3-B2 / #72 — CANCELED dentro do período (FULL) segue importando', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'CANCELED',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue({
      currentPeriodEnd: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });

    processor = buildProcessor('SIEG');
    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-canceled-in',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(xmlBatchCreate).toHaveBeenCalledOnce();
    expect(ingestQueue.add).toHaveBeenCalledOnce();
  });

  it('R3-B2 / #72 — CANCELED após current_period_end encerra sem importar', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'CANCELED',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue({
      currentPeriodEnd: new Date(Date.now() - 60_000),
    });
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });

    processor = buildProcessor('SIEG');
    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-canceled-out',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(xmlBatchCreate).not.toHaveBeenCalled();
    expect(ingestQueue.add).not.toHaveBeenCalled();
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: 'TENANT_ACCESS_DENIED',
        }),
      }),
    );
  });

  it('#72 — concorrência de cota na captura: 2×2 docs com max=3 → um falha QUOTA', async () => {
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });

    let used = 0;
    const max = 3;
    let entered = 0;
    const waiters: Array<() => void> = [];
    quotas.reserveXmlQuota.mockImplementation(async (_tx, _tid, n: number) => {
      await new Promise<void>((resolve) => {
        entered += 1;
        waiters.push(resolve);
        if (entered >= 2) {
          for (const w of waiters) w();
        }
      });
      if (used + n > max) {
        throw new ApiException(
          ErrorCodes.TENANT_QUOTA_EXCEEDED,
          'Cota mensal de XMLs do plano atingida',
          402,
          { used, requested: n, maxXmlsMonth: max },
        );
      }
      used += n;
      return { used, max };
    });

    function buildTwoDocProcessor(): CaptureSyncProcessor {
      const adapters = {
        get: vi.fn().mockReturnValue({
          provider: 'SIEG',
          fetchSinceCursor: vi.fn().mockResolvedValue({
            documents: [
              {
                accessKey44: '12345678901234567890123456789012345678901234',
                docType: 'NFE',
                xmlUtf8: '<nfeA/>',
                issuedAt: '2026-12-15T12:00:00.000Z',
              },
              {
                accessKey44: '12345678901234567890123456789012345678901235',
                docType: 'NFE',
                xmlUtf8: '<nfeB/>',
                issuedAt: '2026-12-15T12:01:00.000Z',
              },
            ],
            nextNsu: '2',
            hasMore: false,
          }),
          testConnection: vi.fn(),
        }),
      };
      return new CaptureSyncProcessor(
        prisma as never,
        crypto as never,
        storage as never,
        adapters as never,
        quotas as never,
        ingestQueue as never,
      );
    }

    const p1 = buildTwoDocProcessor();
    const p2 = buildTwoDocProcessor();
    await Promise.all([
      p1.process({
        data: {
          tenantId: 't1',
          captureJobId: 'cap-race-a',
          credentialId: 'cred-1',
          clientId: 'client-1',
        },
      } as never),
      p2.process({
        data: {
          tenantId: 't1',
          captureJobId: 'cap-race-b',
          credentialId: 'cred-1',
          clientId: 'client-1',
        },
      } as never),
    ]);

    expect(quotas.reserveXmlQuota).toHaveBeenCalledTimes(2);
    expect(used).toBe(2);
    expect(xmlBatchCreate).toHaveBeenCalledOnce();
    expect(ingestQueue.add).toHaveBeenCalledOnce();

    const failed = captureJobUpdate.mock.calls.filter(
      (c) =>
        (c[0] as { data: { status: string; errorMessage?: string } }).data
          .status === 'FAILED' &&
        (c[0] as { data: { errorMessage?: string } }).data.errorMessage ===
          ErrorCodes.TENANT_QUOTA_EXCEEDED,
    );
    expect(failed.length).toBeGreaterThanOrEqual(1);
  });

  it('captura sem documentos não cria lote nem enfileira xml-ingest', async () => {
    credentialFindFirst.mockResolvedValue({
      id: 'cred-1',
      tenantId: 't1',
      clientId: 'client-1',
      provider: 'SIEG',
      active: true,
      credentialsEnc: 'enc',
      lastNsu: null,
    });

    const adapters = {
      get: vi.fn().mockReturnValue({
        provider: 'SIEG',
        fetchSinceCursor: vi.fn().mockResolvedValue({
          documents: [],
          nextNsu: null,
          hasMore: false,
        }),
        testConnection: vi.fn(),
      }),
    };
    processor = new CaptureSyncProcessor(
      prisma as never,
      crypto as never,
      storage as never,
      adapters as never,
      quotas as never,
      ingestQueue as never,
    );

    await processor.process({
      data: {
        tenantId: 't1',
        captureJobId: 'cap-1',
        credentialId: 'cred-1',
        clientId: 'client-1',
      },
    } as never);

    expect(xmlBatchCreate).not.toHaveBeenCalled();
    expect(ingestQueue.add).not.toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
  });
});
