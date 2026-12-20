import { afterEach, describe, expect, it, vi } from 'vitest';

import { batchesApi } from './batches';

describe('batchesApi.upload (#21)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('envia multipart/form-data sem Content-Type JSON e aceita 202', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.method).toBe('POST');
      expect(init?.credentials).toBe('include');
      const headers = init?.headers as Record<string, string>;
      expect(headers['Content-Type']).toBeUndefined();
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.get('clientId')).toBe('11111111-1111-1111-1111-111111111111');
      expect(form.get('competence')).toBe('2026-12');
      return new Response(
        JSON.stringify({
          batchId: '22222222-2222-2222-2222-222222222222',
          status: 'QUEUED',
          clientId: '11111111-1111-1111-1111-111111111111',
          competence: '2026-12',
          eventsUrl: '/api/batches/22222222-2222-2222-2222-222222222222/events',
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const file = new File(['<xml/>'], 'nfe.xml', { type: 'application/xml' });
    const result = await batchesApi.upload({
      file,
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
    });

    expect(result.status).toBe('QUEUED');
    expect(result.batchId).toBe('22222222-2222-2222-2222-222222222222');
  });

  it('propaga envelope 400 VALIDATION_FAILED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            code: 'VALIDATION_FAILED',
            message: 'Arquivo inválido ou corrompido',
            correlationId: 'corr-1',
            details: { reason: 'zip-corrupt' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const file = new File(['x'], 'bad.zip', { type: 'application/zip' });
    await expect(
      batchesApi.upload({
        file,
        clientId: '11111111-1111-1111-1111-111111111111',
        competence: '2026-12',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 400,
      message: 'Arquivo inválido ou corrompido',
    });
  });
});
