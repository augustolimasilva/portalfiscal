'use client';

import Link from 'next/link';

import type { BatchProgressEvent } from '@/lib/api/types-fiscal';
import { isTerminalBatchStatus } from '@/lib/api/sse';
import { batchStatusLabel } from '@/lib/pareto-ui';

type BatchProgressPanelProps = {
  progress: BatchProgressEvent | null;
  competence: string;
  clientId: string;
  sseWarning?: string | null;
};

export function BatchProgressPanel({
  progress,
  competence,
  clientId,
  sseWarning,
}: BatchProgressPanelProps) {
  if (!progress) return null;

  const done = isTerminalBatchStatus(progress.status);
  const pending = Math.max(
    0,
    progress.totalFiles - progress.processedFiles,
  );

  return (
    <div
      data-testid="batch-progress-panel"
      className="space-y-3 rounded-lg border border-border bg-surface2 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-text">
          Progresso do lote · {batchStatusLabel(progress.status)}
        </p>
        <p className="font-mono text-xs tabular-nums text-text3">
          {progress.percent}%
        </p>
      </div>

      <div
        className="h-2 overflow-hidden rounded-full bg-surface3"
        role="progressbar"
        aria-valuenow={progress.percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full rounded-full bg-emerald transition-[width]"
          style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
        />
      </div>

      <dl className="grid grid-cols-2 gap-3 tablet:grid-cols-4">
        <div>
          <dt className="text-xs text-text3">Processadas</dt>
          <dd className="font-mono text-sm tabular-nums text-text">
            {progress.processedFiles}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-text3">Pendentes / fila</dt>
          <dd className="font-mono text-sm tabular-nums text-text">
            {pending}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-text3">Falhas</dt>
          <dd className="font-mono text-sm tabular-nums text-[color:var(--red)]">
            {progress.failedFiles}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-text3">Total no lote</dt>
          <dd className="font-mono text-sm tabular-nums text-text">
            {progress.totalFiles}
          </dd>
        </div>
      </dl>

      {sseWarning ? (
        <p className="text-xs text-amber" role="status">
          {sseWarning}
        </p>
      ) : null}

      {done ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-text2">
            Processamento finalizado ({batchStatusLabel(progress.status)}).
          </p>
          <Link
            href={`/app/prioridades?competence=${encodeURIComponent(competence)}&clientId=${encodeURIComponent(clientId)}`}
            className="inline-flex min-h-touch items-center rounded-md bg-indigo px-3 text-sm font-semibold text-white hover:brightness-110"
          >
            Ver resultado nas Prioridades
          </Link>
        </div>
      ) : (
        <p className="text-xs text-text3">
          Etapa atual: {batchStatusLabel(progress.status)}. Acompanhe em tempo
          real via SSE.
        </p>
      )}
    </div>
  );
}
