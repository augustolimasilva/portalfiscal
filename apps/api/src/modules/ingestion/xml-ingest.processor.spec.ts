import AdmZip from 'adm-zip';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { XmlIngestProcessor } from './xml-ingest.processor';
import { XmlIngestPayloadError } from './xml-ingest.payload';

function buildZipWithXml(fileName = 'doc.xml', xml = '<nfe/>'): Buffer {
  const zip = new AdmZip();
  zip.addFile(fileName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

describe('XmlIngestProcessor (#53)', () => {
  const xmlBatchUpdate = vi.fn();
  const xmlBatchFindFirst = vi.fn();
  const clientFindFirst = vi.fn();
  const withTenant = vi.fn(
    async (_tenantId: string, fn: (tx: unknown) => unknown) =>
      fn({
        xmlBatch: {
          update: xmlBatchUpdate,
          findFirst: xmlBatchFindFirst,
        },
        client: { findFirst: clientFindFirst },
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
    xmlBatchUpdate.mockResolvedValue({});
    clientFindFirst.mockResolvedValue({ taxRegime: 'LUCRO_PRESUMIDO' });
    engine.validateXml.mockResolvedValue({ valid: true });
    progress.publish.mockResolvedValue(undefined);
    storage.putObject.mockResolvedValue(undefined);
    quotas.reserveXmlQuota.mockResolvedValue({ used: 0, max: 1000 });
    withTenant.mockImplementation(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          xmlBatch: {
            update: xmlBatchUpdate,
            findFirst: xmlBatchFindFirst,
          },
          client: { findFirst: clientFindFirst },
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
            findFirst: xmlBatchFindFirst.mockResolvedValue({
              id: 'batch-1',
              processedFiles: 1,
              totalFiles: 1,
              failedFiles: 0,
            }),
          },
          client: { findFirst: clientFindFirst },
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
});
