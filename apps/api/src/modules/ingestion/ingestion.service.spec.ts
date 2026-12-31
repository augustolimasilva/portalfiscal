import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
import { IngestionService } from './ingestion.service';

describe('IngestionService.upload (#53)', () => {
  const xmlBatchCreate = vi.fn();
  const clientFindFirst = vi.fn();
  const prisma = {
    withTenant: vi.fn(
      async (_tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          client: { findFirst: clientFindFirst },
          xmlBatch: { create: xmlBatchCreate },
        }),
    ),
  };
  const storage = { putObject: vi.fn().mockResolvedValue(undefined) };
  const clientScope = { isAssigned: vi.fn().mockResolvedValue(true) };
  const quotas = {
    reserveXmlQuota: vi.fn().mockResolvedValue({ used: 0, max: 1000 }),
    assertXmlQuotaAvailable: vi.fn().mockResolvedValue(undefined),
  };
  const ingestQueue = { add: vi.fn().mockResolvedValue({ id: 'q1' }) };

  let service: IngestionService;

  const owner = {
    realm: 'tenant' as const,
    userId: 'u1',
    tenantId: 't1',
    role: 'TENANT_OWNER' as const,
    email: 'owner@example.com',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clientFindFirst.mockResolvedValue({ id: 'client-1' });
    xmlBatchCreate.mockImplementation(async ({ data }: { data: { id: string } }) => ({
      id: data.id,
    }));
    service = new IngestionService(
      prisma as never,
      storage as never,
      clientScope as never,
      quotas as never,
      ingestQueue as never,
    );
  });

  it('upload ZIP → source=UPLOAD_ZIP, origin=UPLOAD_ZIP, container=ZIP', async () => {
    const result = await service.upload({
      user: owner,
      clientId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      competence: '2026-12',
      fileName: 'lote.zip',
      buffer: Buffer.from('PK fake zip'),
    });

    expect(result.status).toBe('QUEUED');
    expect(xmlBatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source: 'UPLOAD_ZIP' }),
      }),
    );
    expect(ingestQueue.add).toHaveBeenCalledWith(
      'ingest',
      expect.objectContaining({
        container: 'ZIP',
        origin: 'UPLOAD_ZIP',
      }),
      expect.any(Object),
    );
    const payload = ingestQueue.add.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(payload).not.toHaveProperty('source');
  });

  it('upload XML → source=UPLOAD_XML, origin=UPLOAD_XML, container=XML', async () => {
    await service.upload({
      user: owner,
      clientId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      competence: '2026-12',
      fileName: 'nfe.xml',
      buffer: Buffer.from('<nfe/>'),
    });

    expect(xmlBatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source: 'UPLOAD_XML' }),
      }),
    );
    expect(ingestQueue.add).toHaveBeenCalledWith(
      'ingest',
      expect.objectContaining({
        container: 'XML',
        origin: 'UPLOAD_XML',
      }),
      expect.any(Object),
    );
  });

  it('VIEWER não envia lote (403)', async () => {
    await expect(
      service.upload({
        user: { ...owner, role: 'VIEWER' },
        clientId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        competence: '2026-12',
        fileName: 'lote.zip',
        buffer: Buffer.from('PK'),
      }),
    ).rejects.toBeInstanceOf(ApiException);
    expect(ingestQueue.add).not.toHaveBeenCalled();
    expect(xmlBatchCreate).not.toHaveBeenCalled();
  });

  it('FISCAL_ANALYST fora da carteira recebe CLIENT_NOT_ASSIGNED', async () => {
    clientScope.isAssigned.mockResolvedValue(false);
    await expect(
      service.upload({
        user: { ...owner, role: 'FISCAL_ANALYST' },
        clientId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        competence: '2026-12',
        fileName: 'lote.zip',
        buffer: Buffer.from('PK'),
      }),
    ).rejects.toMatchObject({ code: 'CLIENT_NOT_ASSIGNED' });
  });

  it('getOne do tenant B não vê lote do tenant A (filtra tenantId)', async () => {
    prisma.withTenant = vi.fn(
      async (tenantId: string, fn: (tx: unknown) => unknown) =>
        fn({
          xmlBatch: {
            findFirst: vi.fn(async ({ where }: { where: { tenantId: string } }) => {
              expect(where.tenantId).toBe(tenantId);
              return null;
            }),
          },
        }),
    );
    service = new IngestionService(
      prisma as never,
      storage as never,
      clientScope as never,
      quotas as never,
      ingestQueue as never,
    );

    await expect(
      service.getOne(
        { ...owner, tenantId: 'tenant-b' },
        'batch-tenant-a',
      ),
    ).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' });
  });
});
