import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BatchProgressEvent } from '@/lib/api/types-fiscal';

vi.mock('@/lib/api/batches', () => ({
  batchesApi: {
    upload: vi.fn(),
  },
}));

vi.mock('@/lib/api/sse', () => ({
  subscribeBatchProgress: vi.fn(() => ({ close: vi.fn() })),
  isTerminalBatchStatus: (status: string) =>
    ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'].includes(status),
}));

import { batchesApi } from '@/lib/api/batches';
import { subscribeBatchProgress } from '@/lib/api/sse';

import { BatchUpload } from './batch-upload';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BatchUpload (#21)', () => {
  it('bloqueia upload em READ_ONLY com feedback visual', () => {
    render(
      <BatchUpload
        clientId="11111111-1111-1111-1111-111111111111"
        competence="2026-12"
        readOnly
      />,
    );

    expect(screen.getByTestId('upload-read-only')).toHaveTextContent(
      /Upload desabilitado/,
    );
    expect(
      screen.getByRole('button', { name: /Selecionar arquivo/i }),
    ).toBeDisabled();
  });

  it('exibe erro 400 VALIDATION_FAILED do envelope da API', async () => {
    vi.mocked(batchesApi.upload).mockRejectedValue({
      code: 'VALIDATION_FAILED',
      message: 'Arquivo inválido ou corrompido',
      correlationId: 'corr-ui',
      status: 400,
    });

    render(
      <BatchUpload
        clientId="11111111-1111-1111-1111-111111111111"
        competence="2026-12"
        readOnly={false}
      />,
    );

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(['bad'], 'nota.xml', { type: 'application/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(
        screen.getByText('Arquivo inválido ou corrompido'),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/VALIDATION_FAILED/)).toBeNull();
    expect(screen.getByText('Código de suporte')).toBeInTheDocument();
  });

  it('após upload 202 exibe painel de progresso SSE', async () => {
    vi.mocked(batchesApi.upload).mockResolvedValue({
      batchId: '22222222-2222-2222-2222-222222222222',
      status: 'QUEUED',
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      eventsUrl: '/api/batches/22222222-2222-2222-2222-222222222222/events',
    });

    render(
      <BatchUpload
        clientId="11111111-1111-1111-1111-111111111111"
        competence="2026-12"
        readOnly={false}
      />,
    );

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(['<nfe/>'], 'nota.xml', { type: 'application/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId('batch-progress-panel')).toBeInTheDocument();
    });
    expect(screen.getByText(/Progresso do lote/i)).toBeInTheDocument();
  });

  it('ao concluir SSE dispara onBatchSettled para sincronizar Lotes recentes', async () => {
    const settled = vi.fn();
    const completed: BatchProgressEvent = {
      batchId: '22222222-2222-2222-2222-222222222222',
      status: 'COMPLETED',
      processedFiles: 1,
      totalFiles: 1,
      failedFiles: 0,
      percent: 100,
    };

    vi.mocked(batchesApi.upload).mockResolvedValue({
      batchId: completed.batchId,
      status: 'QUEUED',
      clientId: '11111111-1111-1111-1111-111111111111',
      competence: '2026-12',
      eventsUrl: `/api/batches/${completed.batchId}/events`,
    });

    vi.mocked(subscribeBatchProgress).mockImplementation((_batchId, handlers) => {
      queueMicrotask(() => {
        handlers.onProgress({
          ...completed,
          status: 'PROCESSING',
          percent: 50,
        });
        handlers.onComplete?.(completed);
      });
      return { close: vi.fn() };
    });

    render(
      <BatchUpload
        clientId="11111111-1111-1111-1111-111111111111"
        competence="2026-12"
        readOnly={false}
        onBatchSettled={settled}
      />,
    );

    const input = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(['<nfe/>'], 'nota.xml', { type: 'application/xml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(completed);
    });
    expect(
      screen.getByText(/Processamento finalizado \(Concluído\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
  });
});
