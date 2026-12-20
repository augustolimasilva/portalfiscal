'use client';

import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { useId } from 'react';

import { CrcDisclaimerBlock } from '@/components/fiscal/crc-disclaimer-block';
import { SemaphoreBadge } from '@/components/fiscal/semaphore-badge';
import { Button } from '@/components/ui/button';
import type {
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
import {
  findingSeverityLabel,
  findingStatusLabel,
  isInPareto80Band,
} from '@/lib/pareto-ui';

const STATUS_OPTIONS: Array<Extract<FindingStatus, 'IN_REVIEW' | 'RESOLVED' | 'IGNORED'>> = [
  'IN_REVIEW',
  'RESOLVED',
  'IGNORED',
];

type LegalBasisPanelProps = {
  finding: FiscalFinding | null;
  meta: FiscalDisclaimerMeta | null;
  clientRow?: ParetoClientRow | null;
  open: boolean;
  onClose: () => void;
  readOnly: boolean;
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
  statusUpdating = false,
  onStatusChange,
}: LegalBasisPanelProps) {
  const titleId = useId();
  if (!open || !finding) return null;

  const details = parseFindingDetails(finding.detailsJson);
  const rows = buildComparativeRows(details);
  const inPareto =
    clientRow != null ? isInPareto80Band(clientRow) : false;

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
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-full flex-col border-l border-border bg-bg2 shadow-brand tablet:max-w-[420px] desktop:static desktop:z-0 desktop:max-w-none desktop:w-[min(100%,440px)] desktop:shrink-0 desktop:shadow-none"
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
                Faixa Pareto 80%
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
              <dd className="font-mono text-text">{finding.code}</dd>
            </div>
            <div>
              <dt className="text-xs text-text3">fiscalRuleVersionId</dt>
              <dd className="break-all font-mono text-xs text-text2">
                {finding.fiscalRuleVersionId}
              </dd>
            </div>
            {meta ? (
              <>
                <div>
                  <dt className="text-xs text-text3">rtcRegularVersion</dt>
                  <dd className="font-mono text-xs text-text2">
                    {meta.rtcRegularVersion}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-text3">cclasstribDate</dt>
                  <dd className="font-mono text-xs text-text2">
                    {formatIsoDate(meta.cclasstribDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-text3">siscomexNcmDate</dt>
                  <dd className="font-mono text-xs text-text2">
                    {formatIsoDate(meta.siscomexNcmDate)}
                  </dd>
                </div>
              </>
            ) : null}
            <div>
              <dt className="text-xs text-text3">Vigência</dt>
              <dd className="font-mono text-xs text-text2">
                {formatIsoDate(finding.effectiveFrom)} —{' '}
                {formatIsoDate(finding.effectiveTo)}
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
            <Button
              type="button"
              variant="secondary"
              fullWidth
              disabled
              title="Em breve — Sprint 3"
              data-testid="explain-ai-soon"
            >
              Explicar com IA · Em breve
            </Button>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              disabled
              title="Em breve — Sprint 4"
              data-testid="alert-whatsapp-soon"
            >
              Enviar Alerta WhatsApp/E-mail · Em breve
            </Button>
          </section>

          <CrcDisclaimerBlock
            disclaimer={meta?.disclaimer ?? CRC_DISCLAIMER}
          />
        </div>
      </aside>
    </>
  );
}
