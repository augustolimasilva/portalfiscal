'use client';

import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CrcDisclaimerBlock } from '@/components/fiscal/crc-disclaimer-block';
import { Button } from '@/components/ui/button';
import { notificationsApi } from '@/lib/api/notifications';
import { queryKeys } from '@/lib/api/query-keys';
import type {
  NotificationChannelName,
  NotificationPreviewResponse,
} from '@/lib/api/types-fiscal';

export type AlertConfirmDefaults = {
  clientId: string;
  channel?: NotificationChannelName;
  templateName:
    | 'alerta_divergencia_ibs_cbs_v1'
    | 'alerta_apuracao_cbs_v1'
    | 'alerta_relatorio_pronto_v1';
  recipient?: string;
  variables?: {
    clienteNome?: string;
    competencia?: string;
    riscoBrl?: string;
    qtdDivergencias?: string;
    resumo?: string;
  };
};

type AlertConfirmModalProps = {
  open: boolean;
  onClose: () => void;
  tenantId: string;
  defaults: AlertConfirmDefaults | null;
  locked?: boolean;
};

export function AlertConfirmModal({
  open,
  onClose,
  tenantId,
  defaults,
  locked = false,
}: AlertConfirmModalProps) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<NotificationChannelName>('WHATSAPP');
  const [recipient, setRecipient] = useState('');
  const [preview, setPreview] = useState<NotificationPreviewResponse | null>(
    null,
  );
  const [sessionKey, setSessionKey] = useState(0);

  useEffect(() => {
    if (!open || !defaults) return;
    setChannel(defaults.channel ?? 'WHATSAPP');
    setRecipient(defaults.recipient ?? '');
    setPreview(null);
    setSessionKey((value) => value + 1);
  }, [open, defaults]);

  const previewMutation = useMutation({
    mutationKey: ['notification-preview', sessionKey],
    mutationFn: () => {
      if (!defaults) throw new Error('Defaults ausentes');
      return notificationsApi.preview({
        clientId: defaults.clientId,
        channel,
        templateName: defaults.templateName,
        recipient: recipient.trim(),
        variables: defaults.variables ?? {},
      });
    },
    onSuccess: (data) => {
      setPreview(data);
    },
  });

  const confirmMutation = useMutation({
    mutationKey: ['notification-confirm', sessionKey],
    mutationFn: (notificationId: string) =>
      notificationsApi.confirmSend(notificationId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.notifications(tenantId, {}),
      });
      onClose();
    },
  });

  if (!open || !defaults) return null;

  const canPreview = recipient.trim().length >= 3 && !locked;
  const canConfirm = Boolean(preview) && !locked && !confirmMutation.isPending;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-3 tablet:items-center">
      <button
        type="button"
        className="absolute inset-0 bg-black/60"
        aria-label="Cancelar envio de alerta"
        data-testid="alert-modal-backdrop"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="alert-confirm-modal"
        className="relative z-10 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-border bg-bg2 shadow-brand"
      >
        <div className="border-b border-border px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold text-text">
            Confirmar envio de alerta
          </h2>
          <p className="mt-1 text-sm text-text2">
            Revise a prévia. O envio só ocorre após confirmação explícita
            (confirm-send).
          </p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
          {locked ? (
            <p className="text-xs text-amber" data-testid="alert-modal-locked">
              Envio bloqueado: perfil visualizador ou sessão somente leitura.
            </p>
          ) : null}

          <label className="block text-sm text-text2">
            Canal
            <select
              value={channel}
              onChange={(event) => {
                setChannel(event.target.value as NotificationChannelName);
                setPreview(null);
              }}
              disabled={locked}
              data-testid="alert-channel"
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
            >
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">E-mail</option>
            </select>
          </label>

          <label className="block text-sm text-text2">
            Destinatário
            <input
              type="text"
              value={recipient}
              onChange={(event) => {
                setRecipient(event.target.value);
                setPreview(null);
              }}
              disabled={locked}
              placeholder={
                channel === 'WHATSAPP'
                  ? 'Telefone com DDI (ex.: 5511999999999)'
                  : 'e-mail@cliente.com'
              }
              data-testid="alert-recipient"
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm tabular-nums text-text"
            />
          </label>

          <AuthErrorBanner
            error={previewMutation.error ?? confirmMutation.error}
          />

          {preview ? (
            <section
              data-testid="alert-body-preview"
              className="space-y-2 rounded-md border border-border bg-surface2 p-3"
            >
              <h3 className="text-sm font-semibold text-text">
                Prévia da mensagem
              </h3>
              <p className="whitespace-pre-wrap text-sm text-text2">
                {preview.bodyPreview}
              </p>
              <CrcDisclaimerBlock
                disclaimer={preview.meta.disclaimer || CRC_DISCLAIMER}
              />
            </section>
          ) : (
            <p className="text-sm text-text3">
              Gere a prévia antes de confirmar o envio.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
          <Button
            type="button"
            variant="ghost"
            data-testid="alert-cancel"
            onClick={onClose}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!canPreview || previewMutation.isPending}
            data-testid="alert-generate-preview"
            onClick={() => previewMutation.mutate()}
          >
            {previewMutation.isPending ? 'Gerando prévia…' : 'Gerar prévia'}
          </Button>
          <Button
            type="button"
            disabled={!canConfirm}
            data-testid="alert-confirm-send"
            onClick={() => {
              if (!preview) return;
              confirmMutation.mutate(preview.id);
            }}
          >
            {confirmMutation.isPending
              ? 'Enfileirando…'
              : 'Confirmar envio'}
          </Button>
        </div>
      </div>
    </div>
  );
}
