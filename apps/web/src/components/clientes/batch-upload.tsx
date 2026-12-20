'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { BatchProgressPanel } from '@/components/clientes/batch-progress-panel';
import { Button } from '@/components/ui/button';
import { batchesApi } from '@/lib/api/batches';
import { subscribeBatchProgress } from '@/lib/api/sse';
import type { BatchProgressEvent } from '@/lib/api/types-fiscal';
import { isApiError } from '@/lib/api/types';

const ACCEPTED = '.xml,.zip,application/xml,text/xml,application/zip';

type BatchUploadProps = {
  clientId: string | null;
  competence: string;
  readOnly: boolean;
  onUploaded?: (batchId: string) => void;
  /** Disparado quando o SSE/polling chega a status terminal (concluído ou falha). */
  onBatchSettled?: (event: BatchProgressEvent) => void;
};

function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.xml') || name.endsWith('.zip');
}

export function BatchUpload({
  clientId,
  competence,
  readOnly,
  onUploaded,
  onBatchSettled,
}: BatchUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onBatchSettledRef = useRef(onBatchSettled);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [progress, setProgress] = useState<BatchProgressEvent | null>(null);
  const [sseWarning, setSseWarning] = useState<string | null>(null);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [activeClientId, setActiveClientId] = useState<string | null>(null);

  useEffect(() => {
    onBatchSettledRef.current = onBatchSettled;
  }, [onBatchSettled]);

  useEffect(() => {
    if (!activeBatchId) return;
    const sub = subscribeBatchProgress(activeBatchId, {
      onProgress: (event) => setProgress(event),
      onError: (message) => setSseWarning(message),
      onComplete: (event) => {
        setProgress(event);
        onBatchSettledRef.current?.(event);
      },
    });
    return () => sub.close();
  }, [activeBatchId]);

  const startUpload = useCallback(
    async (file: File) => {
      setError(null);
      setSseWarning(null);

      if (readOnly) {
        setError({
          code: 'IMPERSONATION_READ_ONLY',
          message:
            'Upload bloqueado: perfil sem permissão de escrita ou sessão em modo somente leitura.',
          correlationId: 'ui-read-only',
          status: 403,
        });
        return;
      }

      if (!clientId) {
        setError({
          code: 'VALIDATION_FAILED',
          message: 'Selecione um estabelecimento antes de enviar o arquivo.',
          correlationId: 'ui-client-required',
          status: 400,
        });
        return;
      }

      if (!isAcceptedFile(file)) {
        setError({
          code: 'VALIDATION_FAILED',
          message: 'Arquivo inválido. Envie apenas .xml ou .zip.',
          correlationId: 'ui-file-type',
          status: 400,
        });
        return;
      }

      setUploading(true);
      setProgress(null);
      try {
        const response = await batchesApi.upload({
          file,
          clientId,
          competence,
        });
        setActiveBatchId(response.batchId);
        setActiveClientId(response.clientId);
        setProgress({
          batchId: response.batchId,
          status: response.status,
          processedFiles: 0,
          totalFiles: 0,
          failedFiles: 0,
          percent: 0,
        });
        onUploaded?.(response.batchId);
      } catch (err) {
        setError(err);
        if (isApiError(err) && err.code === 'VALIDATION_FAILED') {
          // Mantém envelope amigável já renderizado pelo AuthErrorBanner.
        }
      } finally {
        setUploading(false);
        if (inputRef.current) inputRef.current.value = '';
      }
    },
    [clientId, competence, onUploaded, readOnly],
  );

  return (
    <section className="space-y-3" aria-label="Upload de XML ou ZIP">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
            Upload de lote
          </h2>
          <p className="mt-1 text-xs text-text3">
            Aceita arquivos .xml ou .zip (até 5.000 XMLs). O envio responde 202
            e o progresso atualiza em tempo real.
          </p>
        </div>
      </div>

      {readOnly ? (
        <p
          data-testid="upload-read-only"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          Upload desabilitado: perfil sem permissão de escrita ou sessão
          somente leitura.
        </p>
      ) : null}

      <div
        data-testid="upload-dropzone"
        onDragEnter={(event) => {
          event.preventDefault();
          if (!readOnly) setDragOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!readOnly) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          const file = event.dataTransfer.files?.[0];
          if (file) void startUpload(file);
        }}
        className={[
          'flex min-h-36 flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-6 text-center',
          dragOver
            ? 'border-emerald bg-[color:var(--emerald-soft)]'
            : 'border-border2 bg-surface2/60',
          readOnly ? 'opacity-60' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <p className="text-sm text-text2">
          Arraste o arquivo aqui ou selecione no computador
        </p>
        <Button
          type="button"
          variant="secondary"
          disabled={readOnly || uploading || !clientId}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? 'Enviando…' : 'Selecionar arquivo'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED}
          className="hidden"
          disabled={readOnly || uploading || !clientId}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void startUpload(file);
          }}
        />
        {!clientId ? (
          <p className="text-xs text-amber">
            Selecione um cliente na lista para habilitar o upload.
          </p>
        ) : null}
      </div>

      <AuthErrorBanner error={error} />

      <BatchProgressPanel
        progress={progress}
        competence={competence}
        clientId={activeClientId ?? clientId ?? ''}
        sseWarning={sseWarning}
      />
    </section>
  );
}
