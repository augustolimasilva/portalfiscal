import { batchProgressEventSchema } from '@saas-fiscal/shared';

import { batchesApi } from './batches';
import type { BatchProgressEvent } from './types-fiscal';

const TERMINAL = new Set(['COMPLETED', 'PARTIAL_ERROR', 'FAILED']);

export function isTerminalBatchStatus(status: string): boolean {
  return TERMINAL.has(status);
}

function parseProgressPayload(raw: unknown): BatchProgressEvent | null {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  const parsed = batchProgressEventSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export type BatchProgressSubscription = {
  close: () => void;
};

/**
 * Assina `GET /api/batches/:id/events` via EventSource (cookies de sessão).
 * Em erro de SSE, faz fallback por polling em `GET /api/batches/:id`.
 */
export function subscribeBatchProgress(
  batchId: string,
  handlers: {
    onProgress: (event: BatchProgressEvent) => void;
    onError?: (message: string) => void;
    onComplete?: (event: BatchProgressEvent) => void;
  },
): BatchProgressSubscription {
  let closed = false;
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastEvent: BatchProgressEvent | null = null;

  const finish = (event: BatchProgressEvent) => {
    lastEvent = event;
    handlers.onProgress(event);
    if (isTerminalBatchStatus(event.status)) {
      handlers.onComplete?.(event);
      close();
    }
  };

  const startPolling = () => {
    if (closed || pollTimer) return;
    handlers.onError?.(
      'Conexão SSE interrompida. Acompanhando por polling…',
    );
    pollTimer = setInterval(() => {
      void (async () => {
        try {
          const batch = await batchesApi.getOne(batchId);
          const event = batchesApi.toProgressEvent(batch);
          finish(event);
        } catch {
          handlers.onError?.(
            'Falha ao consultar o progresso do lote. Tentando novamente…',
          );
        }
      })();
    }, 2500);
  };

  const close = () => {
    closed = true;
    source?.close();
    source = null;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  try {
    source = new EventSource(`/api/batches/${batchId}/events`, {
      withCredentials: true,
    });
  } catch {
    startPolling();
    return { close };
  }

  const onMessage = (message: MessageEvent<string>) => {
    const event = parseProgressPayload(message.data);
    if (!event) return;
    finish(event);
  };

  source.addEventListener('batch-progress', onMessage as EventListener);
  source.onmessage = onMessage;

  source.onerror = () => {
    source?.close();
    source = null;
    if (!closed && (!lastEvent || !isTerminalBatchStatus(lastEvent.status))) {
      startPolling();
    }
  };

  return { close };
}
