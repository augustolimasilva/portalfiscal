'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { Button } from '@/components/ui/button';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import { simplesApi } from '@/lib/api/simples';
import type { AuthMeResponse } from '@/lib/api/types';
import type { SimplesCompareResponse } from '@/lib/api/types-fiscal';
import { formatBrl, formatCnpj } from '@/lib/format';
import {
  canRunSimulations,
  isReadOnlySession,
} from '@/lib/impersonation';
import { displayEngineVersion } from '@/lib/labels-ui';
import { buildSimplesCompareRequest } from '@/lib/simples-request';

type SimplesViewProps = {
  me: AuthMeResponse;
  initialClientId?: string;
};

/** Percentuais exibidos na UI (CBS/IBS regular viram fração no payload). */
export const DEFAULT_CBS_REGULAR = '10.4';
export const DEFAULT_IBS_REGULAR = '0.1';

export function SimplesView({ me, initialClientId }: SimplesViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const simLocked = !canRunSimulations(me);

  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [referenceYear, setReferenceYear] = useState(2027);
  const [faturamentoBrl, setFaturamentoBrl] = useState('100000');
  const [comprasComCreditoBrl, setComprasComCreditoBrl] = useState('40000');
  const [outrosCustosBrl, setOutrosCustosBrl] = useState('10000');
  const [aliquotaEfetivaDas, setAliquotaEfetivaDas] = useState('7.30');
  const [pCbsSn, setPCbsSn] = useState('2.20');
  const [pIbsSn, setPIbsSn] = useState('0.03');
  const [percentualClientesB2b, setPercentualClientesB2b] = useState('100');
  const [tCbsRegular, setTCbsRegular] = useState(DEFAULT_CBS_REGULAR);
  const [tIbsRegular, setTIbsRegular] = useState(DEFAULT_IBS_REGULAR);
  const [result, setResult] = useState<SimplesCompareResponse | null>(null);

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = clientsQuery.data?.data ?? [];
  const activeClientId = clientId || clients[0]?.id || '';

  useEffect(() => {
    setResult(null);
  }, [activeClientId, referenceYear]);

  const compareMutation = useMutation({
    mutationFn: () => {
      if (!activeClientId) throw new Error('Selecione um estabelecimento');
      return simplesApi.compare(
        buildSimplesCompareRequest({
          clientId: activeClientId,
          referenceYear,
          premises: {
            faturamentoBrl,
            comprasComCreditoBrl,
            outrosCustosBrl,
            aliquotaEfetivaDasPct: aliquotaEfetivaDas,
            pCbsSnPct: pCbsSn,
            pIbsSnPct: pIbsSn,
            percentualClientesB2bPct: percentualClientesB2b,
            tCbsRegularPct: tCbsRegular,
            tIbsRegularPct: tIbsRegular,
          },
        }),
      );
    },
    onSuccess: (data) => {
      if (data.clientId !== activeClientId || data.referenceYear !== referenceYear) {
        return;
      }
      setResult(data);
    },
  });

  const pdfMutation = useMutation({
    mutationFn: () => {
      if (!result) throw new Error('Compare antes de exportar o PDF');
      return simplesApi.downloadPdf(result.id);
    },
  });

  const error =
    clientsQuery.error ?? compareMutation.error ?? pdfMutation.error;
  const betterResultado =
    result &&
    Number(result.regular.resultadoBrl) > Number(result.simples.resultadoBrl)
      ? 'regular'
      : result
        ? 'simples'
        : null;
  const betterCustoB2b =
    result &&
    Number(result.regular.custoB2bBrl) < Number(result.simples.custoB2bBrl)
      ? 'regular'
      : result
        ? 'simples'
        : null;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="min-w-0">
        <h1 className="text-2xl font-semibold text-text">
          Simples vs Regime Regular
        </h1>
        <p className="mt-1 text-sm text-text2">
          Comparativo com as calculadoras oficiais RTC da Receita Federal
        </p>
      </header>

      <ReadOnlyNotice visible={readOnly} />
      {simLocked && !readOnly ? (
        <div
          role="status"
          data-testid="viewer-simples-locked"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          Perfil visualizador: a simulação comparativa está bloqueada.
        </div>
      ) : null}

      <AuthErrorBanner error={error} />

      <section
        data-testid="simples-premises-note"
        className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
      >
        As alíquotas de CBS/IBS do Simples e a alíquota efetiva do DAS são
        premissas informadas pelo contador — não são calculadas automaticamente
        pelo DAS nesta tela.
      </section>

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
        <label className="text-sm text-text2">
          Estabelecimento
          <select
            data-testid="simples-client-select"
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
          Ano de referência
          <input
            data-testid="simples-year"
            type="number"
            min={2026}
            max={2033}
            value={referenceYear}
            onChange={(event) => setReferenceYear(Number(event.target.value))}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm text-text"
          />
        </label>
      </section>

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
        <NumberField
          label="Faturamento (R$)"
          testId="input-faturamento"
          value={faturamentoBrl}
          onChange={setFaturamentoBrl}
        />
        <NumberField
          label="Compras com crédito (R$)"
          testId="input-compras"
          value={comprasComCreditoBrl}
          onChange={setComprasComCreditoBrl}
        />
        <NumberField
          label="Outros custos (R$)"
          testId="input-outros"
          value={outrosCustosBrl}
          onChange={setOutrosCustosBrl}
        />
        <NumberField
          label="Alíquota efetiva DAS (%)"
          testId="input-aliq-das"
          value={aliquotaEfetivaDas}
          onChange={setAliquotaEfetivaDas}
        />
        <NumberField
          label="Parcela CBS no Simples (%)"
          testId="input-pcbs-sn"
          value={pCbsSn}
          onChange={setPCbsSn}
        />
        <NumberField
          label="Parcela IBS no Simples (%)"
          testId="input-pibs-sn"
          value={pIbsSn}
          onChange={setPIbsSn}
        />
        <NumberField
          label="Percentual de vendas B2B"
          testId="input-pct-b2b"
          value={percentualClientesB2b}
          onChange={setPercentualClientesB2b}
        />
        <NumberField
          label="CBS no Regime Regular (%)"
          testId="input-tcbs-regular"
          value={tCbsRegular}
          onChange={setTCbsRegular}
        />
        <NumberField
          label="IBS no Regime Regular (%)"
          testId="input-tibs-regular"
          value={tIbsRegular}
          onChange={setTIbsRegular}
        />
      </section>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={simLocked || !activeClientId || compareMutation.isPending}
          data-testid="simples-compare"
          onClick={() => compareMutation.mutate()}
        >
          {compareMutation.isPending ? 'Comparando…' : 'Comparar cenários'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={simLocked || !result || pdfMutation.isPending}
          data-testid="simples-export-pdf"
          onClick={() => pdfMutation.mutate()}
        >
          {pdfMutation.isPending ? 'Gerando PDF…' : 'Exportar PDF'}
        </Button>
      </div>

      {compareMutation.isPending ? (
        <LoadingBlock label="Consultando calculadoras RTC…" />
      ) : null}

      {result ? (
        <section className="space-y-4" data-testid="simples-result">
          <div className="grid grid-cols-1 gap-3 desktop:grid-cols-2">
            <CompareCard
              title="Simples Integral (DAS)"
              testId="card-simples"
              highlighted={betterResultado === 'simples'}
              rows={[
                {
                  label: 'Resultado da empresa',
                  value: formatBrl(result.simples.resultadoBrl),
                  testId: 'simples-resultado',
                  emphasize: betterResultado === 'simples',
                },
                {
                  label: 'Crédito B2B',
                  value: formatBrl(result.simples.creditoB2bBrl),
                  testId: 'simples-credito-b2b',
                },
                {
                  label: 'Custo efetivo B2B',
                  value: formatBrl(result.simples.custoB2bBrl),
                  testId: 'simples-custo-b2b',
                  emphasize: betterCustoB2b === 'simples',
                },
                {
                  label: 'DAS',
                  value: formatBrl(result.simples.dasBrl),
                },
              ]}
            />
            <CompareCard
              title='Opção IBS/CBS "Por Fora" (Regime Regular)'
              testId="card-regular"
              highlighted={betterResultado === 'regular'}
              rows={[
                {
                  label: 'Resultado da empresa',
                  value: formatBrl(result.regular.resultadoBrl),
                  testId: 'regular-resultado',
                  emphasize: betterResultado === 'regular',
                  delta: `Δ ${formatBrl(result.regular.deltaResultadoBrl)}`,
                },
                {
                  label: 'Crédito B2B',
                  value: formatBrl(result.regular.creditoB2bBrl),
                  testId: 'regular-credito-b2b',
                },
                {
                  label: 'Custo efetivo B2B',
                  value: formatBrl(result.regular.custoB2bBrl),
                  testId: 'regular-custo-b2b',
                  emphasize: betterCustoB2b === 'regular',
                  delta: `Δ ${formatBrl(result.regular.deltaCustoB2bBrl)}`,
                },
                {
                  label: 'CBS + IBS débito',
                  value: formatBrl(
                    Number(result.regular.cbsDebitoBrl) +
                      Number(result.regular.ibsDebitoBrl),
                  ),
                },
              ]}
            />
          </div>

          <dl
            data-testid="simples-versions"
            className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface2 px-3 py-3 text-xs text-text2 tablet:grid-cols-3"
          >
            <div>
              <dt>Motor Simples</dt>
              <dd
                className="font-mono text-text"
                data-testid="simples-engine-version"
              >
                {displayEngineVersion(result.versions.simplesEngineVersion, {
                  engineMode: result.meta.engineMode,
                })}
              </dd>
            </div>
            <div>
              <dt>Regime regular</dt>
              <dd
                className="font-mono text-text"
                data-testid="regular-engine-version"
              >
                {displayEngineVersion(result.versions.regularEngineVersion, {
                  engineMode: result.meta.engineMode,
                })}
              </dd>
            </div>
            <div>
              <dt>Versão das regras</dt>
              <dd
                className="text-text"
                data-testid="simples-fiscal-rule-version"
              >
                Regime{' '}
                {displayEngineVersion(result.versions.regularEngineVersion, {
                  engineMode: result.meta.engineMode,
                })}
              </dd>
            </div>
          </dl>
          <details className="text-xs text-text3">
            <summary className="cursor-pointer select-none text-text2">
              Detalhe técnico da versão
            </summary>
            <p
              className="mt-1 break-all font-mono text-[11px]"
              data-testid="simples-fiscal-rule-id"
            >
              {result.versions.fiscalRuleVersionId}
            </p>
          </details>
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

function CompareCard({
  title,
  testId,
  highlighted,
  rows,
}: {
  title: string;
  testId: string;
  highlighted: boolean;
  rows: Array<{
    label: string;
    value: string;
    testId?: string;
    emphasize?: boolean;
    delta?: string;
  }>;
}) {
  return (
    <article
      data-testid={testId}
      className={[
        'rounded-lg border px-4 py-4',
        highlighted
          ? 'border-emerald bg-[color:var(--emerald-soft)]/40'
          : 'border-border bg-surface2',
      ].join(' ')}
    >
      <h2 className="text-base font-semibold text-text">{title}</h2>
      {highlighted ? (
        <p className="mt-1 text-xs font-medium text-emerald">
          Melhor resultado neste cenário
        </p>
      ) : null}
      <dl className="mt-3 space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <dt className="text-xs text-text3">{row.label}</dt>
            <dd
              data-testid={row.testId}
              className={[
                'font-mono text-lg tabular-nums',
                row.emphasize ? 'text-emerald' : 'text-text',
              ].join(' ')}
            >
              {row.value}
            </dd>
            {row.delta ? (
              <p className="text-xs text-text3">{row.delta}</p>
            ) : null}
          </div>
        ))}
      </dl>
    </article>
  );
}
