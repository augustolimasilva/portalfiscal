'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { CrcDisclaimerBlock } from '@/components/fiscal/crc-disclaimer-block';
import { LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { Button } from '@/components/ui/button';
import {
  AI_CREDITS_INSUFFICIENT_MESSAGE,
  isAiCreditsInsufficient,
} from '@/lib/ai-credits-ui';
import { aiApi } from '@/lib/api/ai';
import { clientsApi } from '@/lib/api/clients';
import { pricingApi } from '@/lib/api/pricing';
import { queryKeys } from '@/lib/api/query-keys';
import type { AuthMeResponse } from '@/lib/api/types';
import type {
  AiPricingExplanation,
  PricingSimulateResponse,
} from '@/lib/api/types-fiscal';
import {
  currentCompetence,
  formatBrl,
  formatCnpj,
  formatPercent,
  isValidCompetence,
} from '@/lib/format';
import {
  canRunSimulations,
  canUseAiMutations,
  isReadOnlySession,
} from '@/lib/impersonation';
import { buildPricingSimulateRequest } from '@/lib/pricing-request';

type TaxRegimeUi = 'LUCRO_REAL' | 'LUCRO_PRESUMIDO';

type RateProfileUi = 'STANDARD' | 'REDUCTION_60' | 'CUSTOM';

/** Percentuais exibidos na UI (a conversão para fração ocorre no payload). */
export const OFFICIAL_CBS_PCT = '10.4';
export const OFFICIAL_IBS_PCT = '0.1';
export const REDUCTION_CBS_PCT = '4.16';
export const REDUCTION_IBS_PCT = '0.04';

const REGIME_PRESETS: Record<
  TaxRegimeUi,
  { tPc: string; tIcms: string; credAtualPct: string; label: string }
> = {
  LUCRO_REAL: {
    label: 'Lucro Real',
    tPc: '9.25',
    tIcms: '18',
    credAtualPct: '27.25',
  },
  LUCRO_PRESUMIDO: {
    label: 'Lucro Presumido',
    tPc: '3.65',
    tIcms: '18',
    credAtualPct: '18',
  },
};

type PrecificacaoViewProps = {
  me: AuthMeResponse;
  initialClientId?: string;
};

export function PrecificacaoView({
  me,
  initialClientId,
}: PrecificacaoViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const simLocked = !canRunSimulations(me);
  const aiLocked = !canUseAiMutations(me);

  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [competence, setCompetence] = useState(currentCompetence);
  const [regime, setRegime] = useState<TaxRegimeUi>('LUCRO_REAL');
  const [rateProfile, setRateProfile] = useState<RateProfileUi>('STANDARD');
  const [pAtual, setPAtual] = useState('100');
  const [cCompraBruto, setCCompraBruto] = useState('50');
  const [credAtualPct, setCredAtualPct] = useState(
    REGIME_PRESETS.LUCRO_REAL.credAtualPct,
  );
  const [tPc, setTPc] = useState(REGIME_PRESETS.LUCRO_REAL.tPc);
  const [tIcms, setTIcms] = useState(REGIME_PRESETS.LUCRO_REAL.tIcms);
  const [cf, setCf] = useState('16.375');
  const [mAlvo, setMAlvo] = useState('20');
  const [tCbs2027, setTCbs2027] = useState(OFFICIAL_CBS_PCT);
  const [tIbs2027, setTIbs2027] = useState(OFFICIAL_IBS_PCT);
  const [simulation, setSimulation] = useState<PricingSimulateResponse | null>(
    null,
  );
  const [explanation, setExplanation] = useState<AiPricingExplanation | null>(
    null,
  );
  const [creditsAlert, setCreditsAlert] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = clientsQuery.data?.data ?? [];
  const activeClientId = clientId || clients[0]?.id || '';

  useEffect(() => {
    setSimulation(null);
    setExplanation(null);
    setExportMessage(null);
    setCreditsAlert(null);
  }, [activeClientId, competence]);

  const simulateMutation = useMutation({
    mutationFn: () => {
      if (!activeClientId) throw new Error('Selecione um estabelecimento');
      if (!isValidCompetence(competence)) {
        throw new Error('Competência inválida');
      }
      const cbsPct =
        rateProfile === 'REDUCTION_60'
          ? REDUCTION_CBS_PCT
          : rateProfile === 'STANDARD'
            ? OFFICIAL_CBS_PCT
            : tCbs2027;
      const ibsPct =
        rateProfile === 'REDUCTION_60'
          ? REDUCTION_IBS_PCT
          : rateProfile === 'STANDARD'
            ? OFFICIAL_IBS_PCT
            : tIbs2027;
      return pricingApi.simulate(
        buildPricingSimulateRequest({
          clientId: activeClientId,
          competence,
          title: `Precificação 2027 · ${REGIME_PRESETS[regime].label}`,
          rateProfile,
          pAtual,
          tPcPct: tPc,
          tIcmsPct: tIcms,
          cCompraBruto,
          credAtualPct,
          cf,
          mAlvo,
          tCbs2027Pct: cbsPct,
          tIbs2027Pct: ibsPct,
          descricao: `Simulação ${REGIME_PRESETS[regime].label}`,
        }),
      );
    },
    onSuccess: (result) => {
      if (result.clientId !== activeClientId || result.competence !== competence) {
        return;
      }
      setSimulation(result);
      setExplanation(null);
      setExportMessage(null);
    },
  });

  const explainMutation = useMutation({
    mutationFn: (simulationId: string) => aiApi.explainPricing(simulationId),
    onSuccess: (result) => {
      setCreditsAlert(null);
      setExplanation(result.explanation);
    },
    onError: (error) => {
      if (isAiCreditsInsufficient(error)) {
        setCreditsAlert(AI_CREDITS_INSUFFICIENT_MESSAGE);
      }
    },
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'csv' | 'xlsx' | 'pdf') => {
      if (!simulation) throw new Error('Simule antes de exportar');
      return pricingApi.exportAndDownload(simulation.id, format);
    },
    onSuccess: (result) => {
      setExportMessage(`Download iniciado: ${result.filename}`);
    },
  });

  function applyRegime(next: TaxRegimeUi) {
    setRegime(next);
    const preset = REGIME_PRESETS[next];
    setTPc(preset.tPc);
    setTIcms(preset.tIcms);
    setCredAtualPct(preset.credAtualPct);
    if (next === 'LUCRO_REAL') {
      setCCompraBruto('50');
      setCf('16.375');
      setMAlvo('20');
    } else {
      setCCompraBruto('60');
      setCf('10');
      setMAlvo('19.15');
    }
  }

  function applyRateProfile(next: RateProfileUi) {
    setRateProfile(next);
    if (next === 'STANDARD') {
      setTCbs2027(OFFICIAL_CBS_PCT);
      setTIbs2027(OFFICIAL_IBS_PCT);
    } else if (next === 'REDUCTION_60') {
      setTCbs2027(REDUCTION_CBS_PCT);
      setTIbs2027(REDUCTION_IBS_PCT);
    }
  }

  const item = simulation?.items[0] ?? null;
  const error =
    clientsQuery.error ??
    simulateMutation.error ??
    explainMutation.error ??
    exportMutation.error;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">
            Precificação 2027
          </h1>
          <p className="mt-1 text-sm text-text2">
            Comparativo preço atual (por dentro) vs. novo preço (por fora)
          </p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      {simLocked && !readOnly ? (
        <div
          role="status"
          data-testid="viewer-sim-locked"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          Perfil visualizador: simulações e exportações mutáveis estão
          bloqueadas.
        </div>
      ) : null}

      {creditsAlert ? (
        <div
          role="alert"
          data-testid="pricing-ai-credits-insufficient"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          {creditsAlert}
        </div>
      ) : null}

      <AuthErrorBanner
        error={isAiCreditsInsufficient(error) ? null : error}
      />

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
        <label className="text-sm text-text2">
          Estabelecimento
          <select
            data-testid="pricing-client-select"
            value={activeClientId}
            onChange={(event) => setClientId(event.target.value)}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {formatCnpj(client.cnpj)} — {client.razaoSocial}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text2">
          Regime tributário
          <select
            data-testid="pricing-regime"
            value={regime}
            onChange={(event) =>
              applyRegime(event.target.value as TaxRegimeUi)
            }
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            <option value="LUCRO_REAL">Lucro Real</option>
            <option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
          </select>
        </label>
        <fieldset className="text-sm text-text2">
          <legend className="mb-1">Alíquotas CBS / IBS 2027</legend>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={rateProfile === 'STANDARD' ? 'primary' : 'secondary'}
              className="px-3 text-xs"
              data-testid="rate-preset-standard"
              onClick={() => applyRateProfile('STANDARD')}
            >
              Oficial 10,4% / 0,1%
            </Button>
            <Button
              type="button"
              variant={rateProfile === 'REDUCTION_60' ? 'primary' : 'secondary'}
              className="px-3 text-xs"
              data-testid="rate-preset-reduction-60"
              onClick={() => applyRateProfile('REDUCTION_60')}
            >
              Redução 60% · 4,16% / 0,04%
            </Button>
            <Button
              type="button"
              variant={rateProfile === 'CUSTOM' ? 'primary' : 'secondary'}
              className="px-3 text-xs"
              data-testid="rate-preset-custom"
              onClick={() => applyRateProfile('CUSTOM')}
            >
              Manual
            </Button>
          </div>
        </fieldset>
      </section>

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
        <NumberField
          label="Preço atual (R$)"
          testId="input-p-atual"
          value={pAtual}
          onChange={setPAtual}
        />
        <NumberField
          label="PIS/COFINS atual (%)"
          testId="input-t-pc"
          value={tPc}
          onChange={setTPc}
        />
        <NumberField
          label="ICMS/ISS atual (%)"
          testId="input-t-icms"
          value={tIcms}
          onChange={setTIcms}
        />
        <NumberField
          label="Compras brutas (R$)"
          testId="input-c-compra"
          value={cCompraBruto}
          onChange={setCCompraBruto}
        />
        <NumberField
          label="Crédito atual (%)"
          testId="input-cred"
          value={credAtualPct}
          onChange={setCredAtualPct}
        />
        <NumberField
          label="Custo fixo (R$)"
          testId="input-cf"
          value={cf}
          onChange={setCf}
        />
        <NumberField
          label="Margem alvo (R$)"
          testId="input-m-alvo"
          value={mAlvo}
          onChange={setMAlvo}
        />
        <NumberField
          label="CBS 2027 (%)"
          testId="input-t-cbs"
          value={tCbs2027}
          onChange={(value) => {
            setRateProfile('CUSTOM');
            setTCbs2027(value);
          }}
        />
        <NumberField
          label="IBS 2027 (%)"
          testId="input-t-ibs"
          value={tIbs2027}
          onChange={(value) => {
            setRateProfile('CUSTOM');
            setTIbs2027(value);
          }}
        />
      </section>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={simLocked || !activeClientId || simulateMutation.isPending}
          data-testid="pricing-simulate"
          onClick={() => simulateMutation.mutate()}
        >
          {simulateMutation.isPending ? 'Calculando…' : 'Simular 2027'}
        </Button>
      </div>

      {simulateMutation.isPending ? (
        <LoadingBlock label="Calculando precificação determinística…" />
      ) : null}

      {item ? (
        <section className="space-y-4" data-testid="pricing-result">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-[48rem] w-full text-left text-sm">
              <thead className="bg-surface3 text-xs uppercase text-text3">
                <tr>
                  <th className="px-3 py-2">Métrica</th>
                  <th className="px-3 py-2">Atual</th>
                  <th className="px-3 py-2">2027 (preservar margem)</th>
                  <th className="px-3 py-2">Manter preço total</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-border">
                  <td className="px-3 py-2 text-text2">Preço / base</td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.pAtual)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    Preço base {formatBrl(item.pBase2027)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    Preço base {formatBrl(item.keepPrice.pBase2027)}
                  </td>
                </tr>
                <tr className="border-t border-border odd:bg-surface2/40">
                  <td className="px-3 py-2 text-text2">CBS</td>
                  <td className="px-3 py-2 text-text3">—</td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums"
                    data-testid="result-cbs"
                  >
                    {formatBrl(item.cbs2027)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.keepPrice.cbs2027)}
                  </td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-3 py-2 text-text2">IBS</td>
                  <td className="px-3 py-2 text-text3">—</td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums"
                    data-testid="result-ibs"
                  >
                    {formatBrl(item.ibs2027)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.keepPrice.ibs2027)}
                  </td>
                </tr>
                <tr className="border-t border-border odd:bg-surface2/40">
                  <td className="px-3 py-2 text-text2">Preço final</td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.pAtual)}
                  </td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums text-emerald"
                    data-testid="result-p-final"
                  >
                    {formatBrl(item.pFinal2027)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.keepPrice.pFinal2027)}
                  </td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-3 py-2 text-text2">Margem</td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {formatBrl(item.mAlvo)}
                  </td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums"
                    data-testid="result-margem"
                  >
                    {formatBrl(item.margemPreservada)}
                  </td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums"
                    data-testid="result-keep-price-margin"
                  >
                    {formatBrl(item.keepPrice.margemResultante)}
                  </td>
                </tr>
                <tr className="border-t border-border odd:bg-surface2/40">
                  <td className="px-3 py-2 text-text2">Variação de preço (Δ%)</td>
                  <td className="px-3 py-2 text-text3">—</td>
                  <td
                    className="px-3 py-2 font-mono tabular-nums"
                    data-testid="result-delta-pct"
                  >
                    {formatPercent(Number(item.variacaoPrecoPct), 2)}
                  </td>
                  <td className="px-3 py-2 text-text3">0,00%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-xs text-text3">
            Alíquotas aplicadas: CBS{' '}
            <span className="font-mono">{formatRateDisplay(item.tCbs2027)}</span>
            {' · '}IBS{' '}
            <span className="font-mono">{formatRateDisplay(item.tIbs2027)}</span>
          </p>
          <details className="text-xs text-text3">
            <summary className="cursor-pointer select-none text-text2">
              Detalhe técnico da versão das regras
            </summary>
            <p className="mt-1 break-all font-mono text-[11px]">
              {simulation?.meta.fiscalRuleVersionId}
            </p>
          </details>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={aiLocked || explainMutation.isPending || !simulation}
              data-testid="pricing-explain-ai"
              onClick={() => {
                if (!simulation) return;
                explainMutation.mutate(simulation.id);
              }}
            >
              {explainMutation.isPending
                ? 'Gerando explicação…'
                : 'Explicar com IA'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={simLocked || exportMutation.isPending || !simulation}
              data-testid="pricing-export-csv"
              onClick={() => exportMutation.mutate('csv')}
            >
              Export CSV
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={simLocked || exportMutation.isPending || !simulation}
              data-testid="pricing-export-xlsx"
              onClick={() => exportMutation.mutate('xlsx')}
            >
              Export XLSX
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={simLocked || exportMutation.isPending || !simulation}
              data-testid="pricing-export-pdf"
              onClick={() => exportMutation.mutate('pdf')}
            >
              {exportMutation.isPending && exportMutation.variables === 'pdf'
                ? 'Gerando PDF…'
                : 'Exportar PDF Consultivo'}
            </Button>
          </div>

          {exportMessage ? (
            <p className="text-sm text-emerald" data-testid="pricing-export-ok">
              {exportMessage}
            </p>
          ) : null}

          {explanation ? (
            <div
              data-testid="pricing-ai-explanation"
              className="rounded-md border border-indigo bg-[color:var(--indigo-soft)]/40 p-3"
            >
              <h3 className="text-sm font-semibold text-indigo">
                Explicação assistida
              </h3>
              <p className="mt-2 text-sm text-text">
                {explanation.categorySummaryPtBr}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text2">
                {explanation.bulletPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <CrcDisclaimerBlock
            disclaimer={simulation?.meta.disclaimer}
          />
        </section>
      ) : null}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
}) {
  return (
    <label className="text-sm text-text2">
      {label}
      <input
        data-testid={testId}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm tabular-nums text-text"
      />
    </label>
  );
}

function formatRateDisplay(raw: string): string {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return raw;
  const asPct = numeric <= 1 ? numeric * 100 : numeric;
  return `${asPct.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}
