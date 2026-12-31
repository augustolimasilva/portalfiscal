import AdmZip from 'adm-zip';
import { ErrorCodes } from '@saas-fiscal/shared';
import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { XmlIngestProcessor } from './xml-ingest.processor';
import { XmlIngestPayloadError } from './xml-ingest.payload';

function buildZipWithXml(fileName = 'doc.xml', xml = '<nfe/>'): Buffer {
  const zip = new AdmZip();
  zip.addFile(fileName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

const VALID_NFE_XML = `<nfeSimulado>
  <accessKey44>12345678901234567890123456789012345678901234</accessKey44>
  <crt>3</crt>
  <issuerCnpj>11222333000181</issuerCnpj>
  <totalAmountBrl>10.00</totalAmountBrl>
  <declaredCbsBrl>0.09</declaredCbsBrl>
  <declaredIbsBrl>0.01</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>Produto</xProd>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>10.00</unitValueBrl>
    <totalValueBrl>10.00</totalValueBrl>
    <cst>000</cst>
    <cClassTrib>000001</cClassTrib>
    <declaredCbsBrl>0.09</declaredCbsBrl>
    <declaredIbsBrl>0.01</declaredIbsBrl>
    <hasIbscbsGroup>true</hasIbscbsGroup>
  </item>
</nfeSimulado>`;

function buildZipWithValidXmls(count: number): Buffer {
  const zip = new AdmZip();
  for (let i = 0; i < count; i += 1) {
    const key = String(i).padStart(44, '0');
    const xml = VALID_NFE_XML.replace(
      '12345678901234567890123456789012345678901234',
      key,
    );
    zip.addFile(`doc-${i}.xml`, Buffer.from(xml, 'utf8'));
  }
  return zip.toBuffer();
}

describe('XmlIngestProcessor (#53)', () => {
  const xmlBatchUpdate = vi.fn();
  const xmlBatchUpdateMany = vi.fn();
  const xmlBatchFindFirst = vi.fn();
  const xmlBatchFindUnique = vi.fn();
  const captureJobUpdate = vi.fn();
  const clientFindFirst = vi.fn();
  const tenantFindUnique = vi.fn();
  const subscriptionFindFirst = vi.fn();
  const withTenant = vi.fn(
    async (_tenantId: string, fn: (tx: unknown) => unknown) =>
      fn({
        xmlBatch: {
          update: xmlBatchUpdate,
          updateMany: xmlBatchUpdateMany,
          findFirst: xmlBatchFindFirst,
          findUnique: xmlBatchFindUnique,
        },
        captureJob: { update: captureJobUpdate },
        client: { findFirst: clientFindFirst },
        tenant: { findUnique: tenantFindUnique },
        subscription: { findFirst: subscriptionFindFirst },
      }),
  );

  const prisma = { withTenant };
  const storage = { getObject: vi.fn(), putObject: vi.fn() };
  const engine = { validateXml: vi.fn() };
  const progress = { publish: vi.fn() };
  const quotas = {
    reserveXmlQuota: vi.fn().mockResolvedValue({ used: 0, max: 1000 }),
  };
  const auditQueue = { add: vi.fn() };

  let processor: XmlIngestProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    xmlBatchFindFirst.mockResolvedValue({ id: 'batch-1' });
    xmlBatchFindUnique.mockResolvedValue({ id: 'batch-1', reprocessCount: 0 });
    xmlBatchUpdate.mockResolvedValue({});
    xmlBatchUpdateMany.mockResolvedValue({ count: 1 });
    captureJobUpdate.mockResolvedValue({});
    clientFindFirst.mockResolvedValue({ taxRegime: 'LUCRO_PRESUMIDO' });
    tenantFindUnique.mockResolvedValue({
      status: 'ACTIVE',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue(null);
    engine.validateXml.mockResolvedValue({ valid: true });
    progress.publish.mockResolvedValue(undefined);
    storage.putObject.mockResolvedValue(undefined);
    quotas.reserveXmlQuota.mockResolvedValue({ used: 0, max: 1000 });
    withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          xmlBatch: {
            update: xmlBatchUpdate,
            updateMany: xmlBatchUpdateMany,
            findFirst: xmlBatchFindFirst,
            findUnique: xmlBatchFindUnique,
          },
          captureJob: { update: captureJobUpdate },
          client: { findFirst: clientFindFirst },
          tenant: { findUnique: tenantFindUnique },
          subscription: { findFirst: subscriptionFindFirst },
        }),
    );

    processor = new XmlIngestProcessor(
      prisma as never,
      storage as never,
      engine as never,
      progress as never,
      quotas as never,
      auditQueue as never,
    );
  });

  async function runJob(data: Record<string, unknown>): Promise<void> {
    await processor.process({ data } as never);
  }

  it('container=ZIP extrai ZIP e não grava source', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    // parseFiscalXmlDocuments vai falhar no XML mínimo — forçamos falha por arquivo
    // e verificamos que o update nunca inclui source.
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-1',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-1/archive.zip',
        container: 'ZIP',
        origin: 'SIEG',
        quotaReserved: true,
      }),
    ).resolves.toBeUndefined();

    for (const call of xmlBatchUpdate.mock.calls) {
      const data = (call[0] as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty('source');
    }
    expect(storage.getObject).toHaveBeenCalledOnce();
    // Captura já reservou na criação do lote.
    expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
  });

  it('R3-B1 — captura SIEG/quotaReserved não chama reserveXmlQuota de novo', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await runJob({
      tenantId: 't1',
      batchId: 'batch-cap',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-cap/archive.zip',
      container: 'ZIP',
      origin: 'SIEG',
      quotaReserved: true,
    });
    expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
  });

  it('#70 — reprocessamento backoffice (quotaReserved + reprocessCount) não reserva de novo', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    xmlBatchFindUnique.mockResolvedValue({ id: 'batch-rp', reprocessCount: 2 });
    await runJob({
      tenantId: 't1',
      batchId: 'batch-rp',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-rp/archive.zip',
      container: 'ZIP',
      origin: 'UPLOAD_ZIP',
      reprocessCount: 2,
      quotaReserved: true,
    });
    expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
  });

  it('R3-B1 — UPLOAD_ZIP continua reservando cota após extração', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await runJob({
      tenantId: 't1',
      batchId: 'batch-up',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-up/archive.zip',
      container: 'ZIP',
      origin: 'UPLOAD_ZIP',
    });
    expect(quotas.reserveXmlQuota).toHaveBeenCalledWith(
      expect.anything(),
      't1',
      1,
    );
  });

  it('N1/N3 — PUBLIC_API XML com quotaReserved não chama reserveXmlQuota de novo', async () => {
    storage.getObject.mockResolvedValue(
      Buffer.from('<nfeSimulado><accessKey44>1</accessKey44></nfeSimulado>'),
    );
    await runJob({
      tenantId: 't1',
      batchId: 'batch-pub-xml',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-pub-xml/archive.xml',
      container: 'XML',
      origin: 'PUBLIC_API',
      quotaReserved: true,
    });
    expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
  });

  it('N1 — PUBLIC_API ZIP sem quotaReserved ainda reserva após extração', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await runJob({
      tenantId: 't1',
      batchId: 'batch-pub-zip',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-pub-zip/archive.zip',
      container: 'ZIP',
      origin: 'PUBLIC_API',
    });
    expect(quotas.reserveXmlQuota).toHaveBeenCalledWith(
      expect.anything(),
      't1',
      1,
    );
  });

  it('R3-B1 — captura 2 docs (cota ok) termina lote e capture_job COMPLETED', async () => {
    storage.getObject.mockResolvedValue(buildZipWithValidXmls(2));
    const invoiceCreate = vi.fn().mockResolvedValue({ id: 'inv-1' });
    withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          xmlBatch: {
            update: xmlBatchUpdate.mockImplementation(
              async (args: { data: Record<string, unknown> }) => ({
                id: 'batch-cap-ok',
                status: args.data.status ?? 'PROCESSING',
                processedFiles: 2,
                totalFiles: 2,
                failedFiles: 0,
                errorSummary: null,
              }),
            ),
            updateMany: xmlBatchUpdateMany,
            findUnique: xmlBatchFindUnique.mockResolvedValue({
              id: 'batch-cap-ok',
              reprocessCount: 0,
            }),
            findFirst: xmlBatchFindFirst.mockResolvedValue({
              id: 'batch-cap-ok',
              processedFiles: 2,
              totalFiles: 2,
              failedFiles: 0,
            }),
          },
          captureJob: { update: captureJobUpdate },
          client: { findFirst: clientFindFirst },
          tenant: { findUnique: tenantFindUnique },
          subscription: { findFirst: subscriptionFindFirst },
          invoice: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: invoiceCreate,
            findMany: vi.fn().mockResolvedValue([
              { rtcLatencyMs: 10 },
              { rtcLatencyMs: 12 },
            ]),
          },
          clientProductCatalog: {
            upsert: vi.fn().mockResolvedValue({}),
          },
        }),
    );

    await runJob({
      tenantId: 't1',
      batchId: 'batch-cap-ok',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-cap-ok/archive.zip',
      container: 'ZIP',
      origin: 'SIEG',
      quotaReserved: true,
      captureJobId: 'cap-ok',
    });

    expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
    expect(xmlBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'COMPLETED' }),
      }),
    );
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cap-ok' },
        data: expect.objectContaining({
          status: 'COMPLETED',
          errorMessage: null,
        }),
      }),
    );
  });

  it('R3-B1 — lote FAILED espelha capture_job FAILED com o erro', async () => {
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-cap-fail',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-cap-fail/archive.zip',
        container: 'RAR',
        origin: 'SIEG',
        quotaReserved: true,
        captureJobId: 'cap-fail',
      }),
    ).rejects.toBeInstanceOf(XmlIngestPayloadError);

    expect(xmlBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cap-fail' },
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: expect.stringContaining('container inválido'),
        }),
      }),
    );
  });

  it('R3-B1 — ZIP inválido falha lote e capture_job (sem COMPLETED residual)', async () => {
    storage.getObject.mockResolvedValue(Buffer.from('not-a-zip'));
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-bad-zip',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-bad-zip/archive.zip',
        container: 'ZIP',
        origin: 'QIVE',
        quotaReserved: true,
        captureJobId: 'cap-bad-zip',
      }),
    ).rejects.toThrow();

    expect(captureJobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cap-bad-zip' },
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    const statuses = captureJobUpdate.mock.calls.map(
      (c) => (c[0] as { data: { status: string } }).data.status,
    );
    expect(statuses).not.toContain('COMPLETED');
  });

  it('container=XML lê XML único sem passar pelo extrator ZIP', async () => {
    const xmlBuf = Buffer.from(
      `<nfeSimulado>
  <accessKey44>12345678901234567890123456789012345678901234</accessKey44>
  <crt>3</crt>
  <issuerCnpj>11222333000181</issuerCnpj>
  <totalAmountBrl>10.00</totalAmountBrl>
  <declaredCbsBrl>0.09</declaredCbsBrl>
  <declaredIbsBrl>0.01</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>Produto</xProd>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>10.00</unitValueBrl>
    <totalValueBrl>10.00</totalValueBrl>
    <cst>000</cst>
    <cClassTrib>000001</cClassTrib>
    <declaredCbsBrl>0.09</declaredCbsBrl>
    <declaredIbsBrl>0.01</declaredIbsBrl>
    <hasIbscbsGroup>true</hasIbscbsGroup>
  </item>
</nfeSimulado>`,
      'utf8',
    );
    storage.getObject.mockResolvedValue(xmlBuf);

    // Invoice persistence path — mock findUnique/create paths via withTenant
    withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          xmlBatch: {
            update: xmlBatchUpdate,
            updateMany: xmlBatchUpdateMany,
            findUnique: xmlBatchFindUnique,
            findFirst: xmlBatchFindFirst.mockResolvedValue({
              id: 'batch-1',
              processedFiles: 1,
              totalFiles: 1,
              failedFiles: 0,
            }),
          },
          client: { findFirst: clientFindFirst },
          tenant: { findUnique: tenantFindUnique },
          subscription: { findFirst: subscriptionFindFirst },
          invoice: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: 'inv-1' }),
            findMany: vi.fn().mockResolvedValue([{ rtcLatencyMs: 1 }]),
          },
          clientProductCatalog: {
            upsert: vi.fn().mockResolvedValue({}),
          },
        }),
    );

    await runJob({
      tenantId: 't1',
      batchId: 'batch-1',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-1/archive.xml',
      container: 'XML',
      origin: 'UPLOAD_XML',
    });

    for (const call of xmlBatchUpdate.mock.calls) {
      const data = (call[0] as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty('source');
    }
  });

  it('job legado source=UPLOAD_ZIP sem container extrai ZIP', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await runJob({
      tenantId: 't1',
      batchId: 'batch-1',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-1/archive.zip',
      source: 'UPLOAD_ZIP',
    });
    for (const call of xmlBatchUpdate.mock.calls) {
      expect(
        (call[0] as { data: Record<string, unknown> }).data,
      ).not.toHaveProperty('source');
    }
  });

  it('job legado source=UPLOAD_XML sem container lê XML único', async () => {
    storage.getObject.mockResolvedValue(Buffer.from('<x/>', 'utf8'));
    await runJob({
      tenantId: 't1',
      batchId: 'batch-1',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch-1/archive.xml',
      source: 'UPLOAD_XML',
    });
    // XML inválido → arquivo falha, mas não tenta unzip
    for (const call of xmlBatchUpdate.mock.calls) {
      expect(
        (call[0] as { data: Record<string, unknown> }).data,
      ).not.toHaveProperty('source');
    }
  });

  it('container presente sem origin processa sem erro de payload', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-1',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-1/archive.zip',
        container: 'ZIP',
      }),
    ).resolves.toBeUndefined();
  });

  it('container inválido falha e não grava source', async () => {
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-1',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-1/archive.zip',
        container: 'RAR',
        origin: 'SIEG',
      }),
    ).rejects.toBeInstanceOf(XmlIngestPayloadError);

    expect(storage.getObject).not.toHaveBeenCalled();
    for (const call of xmlBatchUpdate.mock.calls) {
      expect(
        (call[0] as { data: Record<string, unknown> }).data,
      ).not.toHaveProperty('source');
    }
    expect(xmlBatchUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('origin desconhecido falha e não grava source', async () => {
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'batch-1',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/batch-1/archive.zip',
        container: 'ZIP',
        origin: 'PROVEDOR_X',
      }),
    ).rejects.toBeInstanceOf(XmlIngestPayloadError);

    expect(storage.getObject).not.toHaveBeenCalled();
    for (const call of xmlBatchUpdate.mock.calls) {
      expect(
        (call[0] as { data: Record<string, unknown> }).data,
      ).not.toHaveProperty('source');
    }
  });

  it('job com tenant divergente não altera lote de outro tenant (RLS)', async () => {
    // withTenant do tenant B não encontra o lote do tenant A
    xmlBatchFindFirst.mockResolvedValue(null);
    xmlBatchUpdate.mockRejectedValue(new Error('Record to update not found'));
    storage.getObject.mockResolvedValue(buildZipWithXml());

    // PROCESSING update falha → job propaga erro; source nunca foi enviado
    await expect(
      runJob({
        tenantId: 'tenant-b',
        batchId: 'batch-tenant-a',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 'tenant-b/c1/2026-12/batch/archive.zip',
        container: 'ZIP',
        origin: 'SIEG',
      }),
    ).rejects.toThrow();

    for (const call of xmlBatchUpdate.mock.calls) {
      expect(
        (call[0] as { data: Record<string, unknown> }).data,
      ).not.toHaveProperty('source');
    }
    expect(withTenant).toHaveBeenCalledWith('tenant-b', expect.any(Function));
  });

  it('lote apagado: falha controlada sem criar lote novo', async () => {
    xmlBatchUpdate.mockRejectedValue(new Error('Record to update not found'));
    await expect(
      runJob({
        tenantId: 't1',
        batchId: 'missing',
        clientId: 'c1',
        competence: '2026-12',
        archiveKey: 't1/c1/2026-12/missing/archive.zip',
        container: 'ZIP',
        origin: 'UPLOAD_ZIP',
      }),
    ).rejects.toThrow();
    expect(storage.getObject).not.toHaveBeenCalled();
  });

  it('ACTIVE (FULL) segue o caminho feliz e lê o archive', async () => {
    storage.getObject.mockResolvedValue(buildZipWithXml());
    await runJob({
      tenantId: 't1',
      batchId: 'batch-1',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch/archive.zip',
      container: 'ZIP',
      origin: 'UPLOAD_ZIP',
    });
    expect(storage.getObject).toHaveBeenCalledOnce();
    expect(tenantFindUnique).toHaveBeenCalled();
  });

  it.each([
    {
      label: 'PAST_DUE',
      status: 'PAST_DUE' as const,
      trialEndsAt: null,
      periodEnd: null,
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
    '#72 TenantAccess — $label → FAILED $code, libera cota reservada, sem archive',
    async ({ status, trialEndsAt, periodEnd, code }) => {
      tenantFindUnique.mockResolvedValue({ status, trialEndsAt });
      subscriptionFindFirst.mockResolvedValue(
        periodEnd ? { currentPeriodEnd: periodEnd } : null,
      );

      // Uso do tenant antes deste lote: 4. Este lote reservou 3 (quotaReserved).
      const otherBatchesUsed = 4;
      let thisBatchTotalFiles = 3;
      const usageBeforeEnqueue = otherBatchesUsed;
      const usageAfterReserve = otherBatchesUsed + thisBatchTotalFiles;
      expect(usageAfterReserve).toBe(7);

      xmlBatchUpdate.mockImplementation(
        async (args: { data?: { totalFiles?: number } }) => {
          if (typeof args.data?.totalFiles === 'number') {
            thisBatchTotalFiles = args.data.totalFiles;
          }
          return {};
        },
      );

      await expect(
        runJob({
          tenantId: 't1',
          batchId: 'batch-1',
          clientId: 'c1',
          competence: '2026-12',
          archiveKey: 't1/c1/2026-12/batch/archive.zip',
          container: 'ZIP',
          origin: 'UPLOAD_ZIP',
          quotaReserved: true,
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof UnrecoverableError &&
          (err as UnrecoverableError).message === code,
      );

      expect(storage.getObject).not.toHaveBeenCalled();
      expect(auditQueue.add).not.toHaveBeenCalled();
      expect(xmlBatchUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'FAILED',
            errorSummary: code,
            totalFiles: 0,
          }),
        }),
      );
      expect(progress.publish).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'FAILED', totalFiles: 0 }),
      );
      // Contador de uso (Σ totalFiles) volta ao valor anterior ao enfileiramento.
      expect(thisBatchTotalFiles).toBe(0);
      expect(otherBatchesUsed + thisBatchTotalFiles).toBe(usageBeforeEnqueue);
      expect(quotas.reserveXmlQuota).not.toHaveBeenCalled();
    },
  );

  it('#72 TenantAccess — CANCELED dentro do período (FULL) processa', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'CANCELED',
      trialEndsAt: null,
    });
    subscriptionFindFirst.mockResolvedValue({
      currentPeriodEnd: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    storage.getObject.mockResolvedValue(buildZipWithXml());

    await runJob({
      tenantId: 't1',
      batchId: 'batch-1',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch/archive.zip',
      container: 'ZIP',
      origin: 'UPLOAD_ZIP',
    });
    expect(storage.getObject).toHaveBeenCalledOnce();
  });

  it('#70 admin reprocess (reprocessCount) ignora PAST_DUE e processa', async () => {
    tenantFindUnique.mockResolvedValue({
      status: 'PAST_DUE',
      trialEndsAt: null,
    });
    xmlBatchFindUnique.mockResolvedValue({ id: 'batch-rp', reprocessCount: 2 });
    storage.getObject.mockResolvedValue(buildZipWithXml());

    await runJob({
      tenantId: 't1',
      batchId: 'batch-rp',
      clientId: 'c1',
      competence: '2026-12',
      archiveKey: 't1/c1/2026-12/batch/archive.zip',
      container: 'ZIP',
      origin: 'UPLOAD_ZIP',
      reprocessCount: 2,
      quotaReserved: true,
    });
    expect(storage.getObject).toHaveBeenCalledOnce();
    // Gate de acesso não consulta tenant quando admin reprocess.
    expect(tenantFindUnique).not.toHaveBeenCalled();
  });
});
