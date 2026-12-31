'use client';

import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CrcDisclaimerBlock } from '@/components/fiscal/crc-disclaimer-block';
import { SemaphoreBadge } from '@/components/fiscal/semaphore-badge';
import {
  AlertConfirmModal,
  type AlertConfirmDefaults,
} from '@/components/notifications/alert-confirm-modal';
import { Button } from '@/components/ui/button';
import {
  AI_CREDITS_INSUFFICIENT_MESSAGE,
  isAiCreditsInsufficient,
} from '@/lib/ai-credits-ui';
import { aiApi } from '@/lib/api/ai';
import type {
  AiExplainFindingDraft,
  FiscalDisclaimerMeta,
  FiscalFinding,
  FindingStatus,
  ParetoClientRow,
} from '@/lib/api/types-fiscal';
import {
  buildComparativeRows,
  parseFindingDetails,
} from '@/lib/finding-details';
import { formatBrl, formatIsoDate } from '@/lib/format';
import { displayEngineVersion, findingCodeLabel } from '@/lib/labels-ui';
import {
  findingSeverityLabel,
  findingStatusLabel,
  isInPareto80Band,
} from '@/lib/pareto-ui';

const STATUS_OPTIONS: Array<
  Extract<FindingStatus, 'IN_REVIEW' | 'RESOLVED' | 'IGNORED'>
> = ['IN_REVIEW', 'RESOLVED', 'IGNORED'];

type LegalBasisPanelProps = {
  finding: FiscalFinding | null;
  meta: FiscalDisclaimerMeta | null;
  clientRow?: ParetoClientRow | null;
  open: boolean;
  onClose: () => void;
  readOnly: boolean;
  aiLocked?: boolean;
  alertLocked?: boolean;
  tenantId?: string;
  statusUpdating?: boolean;
  onStatusChange: (status: 'IN_REVIEW' | 'RESOLVED' | 'IGNORED') => void;
};

export function LegalBasisPanel({
  finding,
  meta,
  clientRow,
  open,
  onClose,
  readOnly,
  aiLocked = false,
  alertLocked = false,
  tenantId = '',
  statusUpdating = false,
  onStatusChange,
}: LegalBasisPanelProps) {
  const titleId = useId();
  const [draft, setDraft] = useState<AiExplainFindingDraft | null>(null);
  const [creditsAlert, setCreditsAlert] = useState<string | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertDefaults, setAlertDefaults] =
    useState<AlertConfirmDefaults | null>(null);

  const explainMutation = useMutation({
    mutationFn: (findingId: string) => aiApi.explainFinding(findingId),
    onSuccess: (result) => {
      if (finding && result.findingId !== finding.id) {
        return;
      }
      setCreditsAlert(null);
      setDraft(result.draft);
    },
    onError: (error) => {
      if (isAiCreditsInsufficient(error)) {
        setCreditsAlert(AI_CREDITS_INSUFFICIENT_MESSAGE);
      }
    },
  });

  useEffect(() => {
    setDraft(null);
    setCreditsAlert(null);
    explainMutation.reset();
  }, [finding?.id]);

  // Em mobile/tablet o painel cobre o rodapé do shell: CRC fica no painel
  // e o rodapé do AppShell é ocultado para manter uma única ocorrência.
  useEffect(() => {
    if (!open) return;
    document.body.dataset.legalBasisOpen = 'true';
    const footer = document.querySelector<HTMLElement>(
      '[data-testid="app-crc-footer"]',
    );
    const mq = window.matchMedia('(min-width: 1280px)');
    const apply = () => {
      if (!footer) return;
      if (mq.matches) {
        footer.classList.remove('hidden');
      } else {
        footer.classList.add('hidden');
      }
    };
    apply();
    mq.addEventListener('change', apply);
    return () => {
      delete document.body.dataset.legalBasisOpen;
      footer?.classList.remove('hidden');
      mq.removeEventListener('change', apply);
    };
  }, [open]);

  if (!open || !finding) return null;

  const details = parseFindingDetails(finding.detailsJson);
  const rows = buildComparativeRows(details);
  const inPareto = clientRow != null ? isInPareto80Band(clientRow) : false;
  const panelDisclaimer = meta?.disclaimer?.trim()
    ? meta.disclaimer
    : undefined;

  return (
    <>
      <button
        type="button"
        aria-label="Fechar painel de base legal"
        className="fixed inset-0 z-40 bg-black/50 desktop:hidden"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="legal-basis-panel"
        className="fixed inset-x-0 bottom-0 top-12 z-50 flex max-h-[calc(100dvh-3rem)] w-full max-w-full flex-col border-l border-t border-border bg-bg2 shadow-brand tablet:inset-y-0 tablet:left-auto tablet:right-0 tablet:top-0 tablet:max-h-none tablet:max-w-[420px] tablet:border-t-0 desktop:static desktop:z-0 desktop:max-h-none desktop:max-w-none desktop:w-[min(100%,440px)] desktop:shrink-0 desktop:border-0 desktop:shadow-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-text">
              Base legal
            </h2>
            <p className="mt-1 truncate text-sm text-text2">{finding.title}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            className="px-3"
            onClick={onClose}
          >
            Fechar
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-border2 px-2 py-1 text-xs text-text2">
              {findingSeverityLabel(finding.severity)}
            </span>
            <span className="rounded-md border border-border2 px-2 py-1 text-xs text-text2">
              {findingStatusLabel(finding.status)}
            </span>
            {clientRow ? (
              <SemaphoreBadge semaphore={clientRow.semaphore} />
            ) : null}
            {inPareto ? (
              <span
                data-testid="pareto-80-tag"
                className="rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2 py-1 text-xs font-medium text-indigo"
              >
                Faixa 80%
                {clientRow
                  ? ` · ${clientRow.cumulativeRiskPercent.toLocaleString('pt-BR')}%`
                  : ''}
              </span>
            ) : null}
          </div>

          <dl className="grid grid-cols-1 gap-2 text-sm">
            <div>
              <dt className="text-xs text-text3">Risco</dt>
              <dd className="font-mono tabular-nums text-text">
                {formatBrl(finding.riskBrl)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text3">Código</dt>
              <dd className="text-text">{findingCodeLabel(finding.code)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text3">Versão das regras</dt>
              <dd className="text-xs text-text2">
                Vigente desde {formatIsoDate(finding.effectiveFrom)}
              </dd>
            </div>
            {meta ? (
              <>
                <div>
                  <dt className="text-xs text-text3">Regime regular</dt>
                  <dd
                    className="font-mono text-xs text-text2"
                    data-testid="legal-basis-regime-version"
                  >
                    {displayEngineVersion(meta.rtcRegularVersion, {
                      engineMode: meta.engineMode,
                    })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-text3">
                    Data da tabela de classificação
                  </dt>
                  <dd className="font-mono text-xs text-text2">
                    {formatIsoDate(meta.cclasstribDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-text3">Data NCM (Siscomex)</dt>
                  <dd className="font-mono text-xs text-text2">
                    {formatIsoDate(meta.siscomexNcmDate)}
                  </dd>
                </div>
              </>
            ) : null}
            <details className="text-xs text-text3">
              <summary className="cursor-pointer select-none text-text2">
                Detalhe técnico da versão
              </summary>
              <p className="mt-1 break-all font-mono text-[11px]">
                {finding.fiscalRuleVersionId}
              </p>
            </details>
            <div>
              <dt className="text-xs text-text3">Vigência</dt>
              <dd
                className="font-mono text-xs text-text2"
                data-testid="legal-basis-vigencia"
              >
                {finding.effectiveTo
                  ? `${formatIsoDate(finding.effectiveFrom)} — ${formatIsoDate(finding.effectiveTo)}`
                  : `a partir de ${formatIsoDate(finding.effectiveFrom)}`}
              </dd>
            </div>
          </dl>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-text">Embasamento</h3>
            <p className="font-mono text-xs text-indigo">{finding.legalBasisRef}</p>
            <p className="text-sm leading-relaxed text-text2">
              {finding.legalBasisText ?? 'Texto legal não disponível.'}
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-text">
              Declarado vs. Recalculado
            </h3>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="min-w-[28rem] w-full text-left text-xs">
                <thead className="bg-surface3 text-text3">
                  <tr>
                    <th className="px-2 py-2">Campo</th>
                    <th className="px-2 py-2">Declarado</th>
                    <th className="px-2 py-2">Recalculado</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.field} className="border-t border-border">
                      <td className="px-2 py-1.5 text-text2">{row.field}</td>
                      <td className="px-2 py-1.5 font-mono tabular-nums text-text">
                        {row.declared}
                      </td>
                      <td className="px-2 py-1.5 font-mono tabular-nums text-text">
                        {row.recalculated}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-text">Status do achado</h3>
            {readOnly ? (
              <p className="text-xs text-amber">
                Alteração de status bloqueada: perfil sem permissão de escrita ou
                sessão somente leitura.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {STATUS_OPTIONS.map((status) => (
                <Button
                  key={status}
                  type="button"
                  variant={finding.status === status ? 'primary' : 'secondary'}
                  disabled={readOnly || statusUpdating}
                  data-testid={`finding-status-${status}`}
                  onClick={() => onStatusChange(status)}
                >
                  {findingStatusLabel(status)}
                </Button>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            {aiLocked ? (
              <p className="text-xs text-amber" data-testid="explain-ai-locked">
                Explicar com IA bloqueado: perfil visualizador ou sessão somente
                leitura.
              </p>
            ) : null}
            {creditsAlert ? (
              <div
                role="alert"
                data-testid="explain-ai-credits-insufficient"
                className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-xs text-amber"
              >
                {creditsAlert}
              </div>
            ) : null}
            <AuthErrorBanner
              error={
                isAiCreditsInsufficient(explainMutation.error)
                  ? null
                  : explainMutation.error
              }
            />
            <Button
              type="button"
              variant="secondary"
              fullWidth
              disabled={aiLocked || explainMutation.isPending}
              data-testid="explain-ai"
              onClick={() => {
                setDraft(null);
                explainMutation.mutate(finding.id);
              }}
            >
              {explainMutation.isPending
                ? 'Gerando explicação…'
                : 'Explicar com IA'}
            </Button>
            {alertLocked ? (
              <p className="text-xs text-amber" data-testid="alert-locked">
                Envio de alerta bloqueado: perfil visualizador ou sessão somente
                leitura.
              </p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              fullWidth
              disabled={alertLocked}
              data-testid="alert-whatsapp-email"
              onClick={() => {
                if (!finding) return;
                setAlertDefaults({
                  clientId: finding.clientId,
                  channel: 'WHATSAPP',
                  templateName: 'alerta_divergencia_ibs_cbs_v1',
                  recipient: '',
                  variables: {
                    clienteNome: clientRow?.razaoSocial,
                    competencia: finding.competence,
                    riscoBrl: finding.riskBrl,
                    resumo: draft?.plainExplanationPtBr ?? finding.title,
                  },
                });
                setAlertOpen(true);
              }}
            >
              Enviar Alerta WhatsApp/E-mail
            </Button>
          </section>

          {draft ? (
            <section
              data-testid="explain-ai-result"
              className="space-y-3 rounded-md border border-indigo bg-[color:var(--indigo-soft)]/40 p-3"
            >
              <h3 className="text-sm font-semibold text-indigo">
                Explicação assistida (rascunho)
              </h3>
              <p className="text-sm leading-relaxed text-text">
                {draft.plainExplanationPtBr}
              </p>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text3">
                  Checklist de ação
                </p>
                <ol className="mt-1 list-decimal space-y-1 pl-4 text-sm text-text2">
                  {draft.actionChecklist.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text3">
                  Assunto do e-mail
                </p>
                <p className="mt-1 text-sm text-text">{draft.emailSubjectPtBr}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text3">
                  Rascunho WhatsApp
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-text2">
                  {draft.whatsappDraftPtBr}
                </p>
              </div>
              <p className="text-xs text-text3">
                Nenhum envio automático é disparado — apenas rascunho para
                revisão humana.
              </p>
            </section>
          ) : null}

        </div>

        <div
          data-testid="legal-basis-crc"
          className="shrink-0 border-t border-border bg-bg2 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] desktop:hidden"
        >
          <CrcDisclaimerBlock disclaimer={panelDisclaimer} />
        </div>
      </aside>

      <AlertConfirmModal
        open={alertOpen}
        onClose={() => setAlertOpen(false)}
        tenantId={tenantId}
        defaults={alertDefaults}
        locked={alertLocked}
      />
    </>
  );
}
