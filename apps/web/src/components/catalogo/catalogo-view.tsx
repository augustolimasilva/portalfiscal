'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { Button } from '@/components/ui/button';
import {
  AI_CREDITS_INSUFFICIENT_MESSAGE,
  aiCreditsLabel,
  isAiCreditsInsufficient,
} from '@/lib/ai-credits-ui';
import { catalogApi } from '@/lib/api/catalog';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import type { AuthMeResponse } from '@/lib/api/types';
import type {
  CatalogApprovalStatus,
  CatalogItem,
  ClassifyResponse,
} from '@/lib/api/types-fiscal';
import {
  catalogStatusLabel,
  isManualReviewStatus,
} from '@/lib/catalog-ui';
import { formatBrl, formatCnpj } from '@/lib/format';
import {
  canUseAiMutations,
  isReadOnlySession,
} from '@/lib/impersonation';

type CatalogoViewProps = {
  me: AuthMeResponse;
  initialClientId?: string;
};

const STATUS_FILTERS: Array<{ value: '' | CatalogApprovalStatus; label: string }> =
  [
    { value: '', label: 'Todos os status' },
    { value: 'PENDING_AI', label: 'Pendente de IA' },
    { value: 'AI_SUGGESTED', label: 'Sugestão da IA' },
    { value: 'MANUAL_REVIEW', label: 'Revisão manual' },
    { value: 'APPROVED', label: 'Aprovado' },
  ];

export function CatalogoView({ me, initialClientId }: CatalogoViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const aiLocked = !canUseAiMutations(me);
  const queryClient = useQueryClient();

  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [status, setStatus] = useState<'' | CatalogApprovalStatus>('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [approveDraft, setApproveDraft] = useState<{
    id: string;
    cst: string;
    cClassTrib: string;
  } | null>(null);
  const [creditsAlert, setCreditsAlert] = useState<string | null>(null);
  const [classifyNotice, setClassifyNotice] = useState<string | null>(null);

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = clientsQuery.data?.data ?? [];
  const activeClientId = clientId || clients[0]?.id || '';

  const catalogFilters = {
    clientId: activeClientId || undefined,
    status: status || undefined,
    page: 1,
    pageSize: 50,
  };

  const catalogQuery = useQuery({
    queryKey: queryKeys.catalog(tenantId, catalogFilters),
    queryFn: ({ signal }) =>
      catalogApi.list({
        ...catalogFilters,
        signal,
      }),
    enabled: Boolean(activeClientId),
  });

  const items = useMemo(() => {
    const rows = catalogQuery.data?.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter(
      (row) =>
        row.ncm.includes(term) ||
        row.sampleDescription.toLowerCase().includes(term) ||
        (row.suggestedCclasstrib ?? '').toLowerCase().includes(term) ||
        (row.approvedCclasstrib ?? '').toLowerCase().includes(term),
    );
  }, [catalogQuery.data?.data, search]);

  const classifyMutation = useMutation({
    mutationFn: (input: { catalogId?: string; catalogIds?: string[] }) => {
      if (!activeClientId) {
        throw new Error('Selecione um estabelecimento');
      }
      if (input.catalogIds && input.catalogIds.length > 0) {
        return catalogApi.classify({
          clientId: activeClientId,
          batch: true,
          catalogIds: input.catalogIds,
        });
      }
      if (!input.catalogId) {
        throw new Error('Informe o item do catálogo');
      }
      return catalogApi.classify({
        clientId: activeClientId,
        catalogId: input.catalogId,
        batch: false,
      });
    },
    onSuccess: async (result: ClassifyResponse) => {
      setCreditsAlert(null);
      setSelectedIds([]);
      if ('accepted' in result && result.accepted) {
        setClassifyNotice(
          `Classificação em lote enfileirada para ${result.catalogCount} item(ns). A lista será atualizada ao concluir o processamento.`,
        );
      } else if (
        'status' in result &&
        result.status === 'MANUAL_REVIEW' &&
        result.suggestion == null
      ) {
        setClassifyNotice(
          'O item foi marcado para revisão manual: a IA não devolveu sugestão com candidatos oficiais suficientes. A classificação deve ser feita pelo contador.',
        );
      } else {
        setClassifyNotice(null);
      }
      await queryClient.invalidateQueries({
        queryKey: ['catalog', tenantId],
      });
    },
    onError: (error) => {
      if (isAiCreditsInsufficient(error)) {
        setCreditsAlert(AI_CREDITS_INSUFFICIENT_MESSAGE);
      }
    },
  });

  const approveMutation = useMutation({
    mutationFn: (input: {
      catalogId: string;
      approvedCst: string;
      approvedCclasstrib: string;
    }) =>
      catalogApi.approve(input.catalogId, {
        approvedCst: input.approvedCst,
        approvedCclasstrib: input.approvedCclasstrib,
      }),
    onSuccess: async () => {
      setApproveDraft(null);
      await queryClient.invalidateQueries({
        queryKey: ['catalog', tenantId],
      });
    },
  });

  function toggleSelected(id: string) {
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((row) => row !== id)
        : [...current, id],
    );
  }

  function openApprove(item: CatalogItem) {
    setApproveDraft({
      id: item.id,
      cst: item.suggestedCst ?? item.approvedCst ?? '',
      cClassTrib: item.suggestedCclasstrib ?? item.approvedCclasstrib ?? '',
    });
  }

  const error =
    clientsQuery.error ??
    catalogQuery.error ??
    classifyMutation.error ??
    approveMutation.error;

  const creditsText = aiCreditsLabel(
    me.quotas.aiCreditsUsed,
    me.quotas.aiCreditsMax,
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">
            Catálogo · Copiloto cClassTrib
          </h1>
          <p className="mt-1 text-sm text-text2">
            Sugestões assistidas com aprovação humana obrigatória
          </p>
        </div>
        <p
          data-testid="ai-credits-balance"
          className="rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-3 py-2 text-sm text-indigo"
        >
          {creditsText}
        </p>
      </header>

      <ReadOnlyNotice visible={readOnly} />
      {aiLocked && !readOnly ? (
        <div
          role="status"
          data-testid="viewer-ai-locked"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          Perfil visualizador: classificação e aprovação com IA estão
          bloqueadas.
        </div>
      ) : null}

      {creditsAlert ? (
        <div
          role="alert"
          data-testid="ai-credits-insufficient"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber"
        >
          {creditsAlert}
        </div>
      ) : null}

      {classifyNotice ? (
        <div
          role="status"
          data-testid="classify-notice"
          className="rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-3 py-2 text-sm text-indigo"
        >
          {classifyNotice}
        </div>
      ) : null}

      <AuthErrorBanner
        error={
          isAiCreditsInsufficient(error) ? null : error
        }
      />

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-3">
        <label className="text-sm text-text2">
          Estabelecimento
          <select
            data-testid="catalog-client-select"
            value={activeClientId}
            onChange={(event) => {
              setClientId(event.target.value);
              setSelectedIds([]);
            }}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            {clients.length === 0 ? (
              <option value="">Carregando estabelecimentos…</option>
            ) : null}
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {formatCnpj(client.cnpj)} — {client.razaoSocial}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text2">
          Status
          <select
            data-testid="catalog-status-filter"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as '' | CatalogApprovalStatus)
            }
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            {STATUS_FILTERS.map((option) => (
              <option key={option.label} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text2">
          Busca (NCM / descrição)
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Ex.: 22030000 ou cerveja"
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          />
        </label>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={aiLocked || selectedIds.length === 0 || classifyMutation.isPending}
          data-testid="classify-batch"
          onClick={() =>
            classifyMutation.mutate({ catalogIds: selectedIds })
          }
        >
          Classificar selecionados com IA
        </Button>
        {selectedIds.length > 0 ? (
          <p className="self-center text-xs text-text3">
            {selectedIds.length} item(ns) selecionado(s)
          </p>
        ) : null}
      </div>

      {clientsQuery.isLoading || catalogQuery.isLoading ? (
        <LoadingBlock label="Carregando catálogo…" />
      ) : null}

      {!catalogQuery.isLoading && activeClientId && items.length === 0 ? (
        <EmptyBlock
          title="Nenhum produto no catálogo"
          description="Faça upload de XMLs neste estabelecimento ou ajuste os filtros."
        />
      ) : null}

      {items.length > 0 ? (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-border tablet:block">
            <table className="min-w-[64rem] w-full text-left text-sm">
              <thead className="bg-surface3 text-xs uppercase text-text3">
                <tr>
                  <th className="px-3 py-2">Sel.</th>
                  <th className="px-3 py-2">NCM</th>
                  <th className="px-3 py-2">Descrição</th>
                  <th className="px-3 py-2">CST / cClassTrib</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Confiança</th>
                  <th className="px-3 py-2">Base legal</th>
                  <th className="px-3 py-2">Ações</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <CatalogTableRow
                    key={item.id}
                    item={item}
                    selected={selectedIds.includes(item.id)}
                    aiLocked={aiLocked}
                    classifying={classifyMutation.isPending}
                    onToggle={() => toggleSelected(item.id)}
                    onClassify={() =>
                      classifyMutation.mutate({ catalogId: item.id })
                    }
                    onApprove={() => openApprove(item)}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <ul className="space-y-3 tablet:hidden" data-testid="catalog-mobile-cards">
            {items.map((item) => (
              <li
                key={item.id}
                data-testid={`catalog-card-${item.id}`}
                className={[
                  'rounded-lg border px-3 py-3',
                  isManualReviewStatus(item.status)
                    ? 'border-amber bg-[color:var(--amber-soft)]'
                    : 'border-border bg-surface2',
                ].join(' ')}
              >
                <div className="flex items-start justify-between gap-2">
                  <label className="flex items-center gap-2 text-sm text-text2">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(item.id)}
                      onChange={() => toggleSelected(item.id)}
                      className="size-4"
                    />
                    <span className="font-mono tabular-nums text-text">
                      {item.ncm}
                    </span>
                  </label>
                  <CatalogStatusBadge status={item.status} />
                </div>
                <p className="mt-2 text-sm text-text">{item.sampleDescription}</p>
                {item.aiExplanation ? (
                  <p
                    className="mt-1 text-xs leading-relaxed text-text2"
                    data-testid={`catalog-ai-explanation-${item.id}`}
                  >
                    {item.aiExplanation}
                  </p>
                ) : null}
                <dl className="mt-2 grid grid-cols-1 gap-1 text-xs text-text2">
                  <div>
                    Sugerido:{' '}
                    <span className="font-mono text-text">
                      {item.suggestedCst ?? '—'} /{' '}
                      {item.suggestedCclasstrib ?? '—'}
                    </span>
                  </div>
                  <div>
                    Aprovado:{' '}
                    <span className="font-mono text-text">
                      {item.approvedCst ?? '—'} /{' '}
                      {item.approvedCclasstrib ?? '—'}
                    </span>
                  </div>
                  <div>
                    Confiança:{' '}
                    {item.aiConfidence != null
                      ? `${item.aiConfidence}%`
                      : '—'}
                  </div>
                  <div>Base legal: {item.legalBasisRef ?? '—'}</div>
                  <details className="text-xs text-text3">
                    <summary className="cursor-pointer select-none text-text2">
                      Versão das regras (detalhe técnico)
                    </summary>
                    <p className="mt-1 break-all font-mono text-[11px]">
                      {item.fiscalRuleVersionId ?? '—'}
                    </p>
                  </details>
                  <div>Volume: {formatBrl(item.totalVolumeBrl)}</div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={aiLocked || classifyMutation.isPending}
                    onClick={() =>
                      classifyMutation.mutate({ catalogId: item.id })
                    }
                  >
                    Classificar com IA
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={aiLocked || approveMutation.isPending}
                    onClick={() => openApprove(item)}
                  >
                    Aprovar / Corrigir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {approveDraft ? (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="approve-dialog"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 tablet:items-center"
        >
          <div className="w-full max-w-md rounded-lg border border-border bg-bg2 p-4 shadow-brand">
            <h2 className="text-base font-semibold text-text">
              Aprovar classificação
            </h2>
            <p className="mt-1 text-sm text-text2">
              Confirme a sugestão ou ajuste CST e cClassTrib antes de gravar
              como aprovado.
            </p>
            <label className="mt-3 block text-sm text-text2">
              CST aprovado
              <input
                data-testid="approve-cst"
                value={approveDraft.cst}
                onChange={(event) =>
                  setApproveDraft({ ...approveDraft, cst: event.target.value })
                }
                className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm text-text"
              />
            </label>
            <label className="mt-3 block text-sm text-text2">
              cClassTrib aprovado
              <input
                data-testid="approve-cclasstrib"
                value={approveDraft.cClassTrib}
                onChange={(event) =>
                  setApproveDraft({
                    ...approveDraft,
                    cClassTrib: event.target.value,
                  })
                }
                className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm text-text"
              />
            </label>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                disabled={
                  aiLocked ||
                  !approveDraft.cst.trim() ||
                  !approveDraft.cClassTrib.trim() ||
                  approveMutation.isPending
                }
                data-testid="confirm-approve"
                onClick={() =>
                  approveMutation.mutate({
                    catalogId: approveDraft.id,
                    approvedCst: approveDraft.cst.trim(),
                    approvedCclasstrib: approveDraft.cClassTrib.trim(),
                  })
                }
              >
                Gravar como aprovado
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setApproveDraft(null)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CatalogStatusBadge({ status }: { status: CatalogApprovalStatus }) {
  const manual = isManualReviewStatus(status);
  return (
    <span
      data-testid={`catalog-status-${status}`}
      className={[
        'rounded-md border px-2 py-1 text-xs font-medium',
        manual
          ? 'border-amber bg-[color:var(--amber-soft)] text-amber'
          : status === 'APPROVED'
            ? 'border-emerald bg-[color:var(--emerald-soft)] text-emerald'
            : status === 'AI_SUGGESTED'
              ? 'border-indigo bg-[color:var(--indigo-soft)] text-indigo'
              : 'border-border2 text-text2',
      ].join(' ')}
    >
      {manual ? `⚠ ${catalogStatusLabel(status)}` : catalogStatusLabel(status)}
    </span>
  );
}

function CatalogTableRow({
  item,
  selected,
  aiLocked,
  classifying,
  onToggle,
  onClassify,
  onApprove,
}: {
  item: CatalogItem;
  selected: boolean;
  aiLocked: boolean;
  classifying: boolean;
  onToggle: () => void;
  onClassify: () => void;
  onApprove: () => void;
}) {
  const manual = isManualReviewStatus(item.status);
  return (
    <tr
      data-testid={`catalog-row-${item.id}`}
      className={[
        'border-t border-border',
        manual ? 'bg-[color:var(--amber-soft)]' : 'odd:bg-surface2/40',
      ].join(' ')}
    >
      <td className="px-3 py-2">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`Selecionar ${item.ncm}`}
          className="size-4"
        />
      </td>
      <td className="px-3 py-2 font-mono tabular-nums text-text">{item.ncm}</td>
      <td className="max-w-[16rem] px-3 py-2 text-text">
        <span className="line-clamp-2">{item.sampleDescription}</span>
        {item.aiExplanation ? (
          <p
            className="mt-1 line-clamp-2 text-xs text-text2"
            data-testid={`catalog-ai-explanation-${item.id}`}
          >
            {item.aiExplanation}
          </p>
        ) : null}
      </td>
      <td className="px-3 py-2 font-mono text-xs text-text">
        <div>
          Sug.: {item.suggestedCst ?? '—'} / {item.suggestedCclasstrib ?? '—'}
        </div>
        <div className="text-text3">
          Apr.: {item.approvedCst ?? '—'} / {item.approvedCclasstrib ?? '—'}
        </div>
      </td>
      <td className="px-3 py-2">
        <CatalogStatusBadge status={item.status} />
      </td>
      <td className="px-3 py-2 font-mono tabular-nums text-text">
        {item.aiConfidence != null ? `${item.aiConfidence}%` : '—'}
      </td>
      <td className="max-w-[12rem] px-3 py-2 text-xs text-text2">
        <p className="truncate">{item.legalBasisRef ?? '—'}</p>
        <details className="mt-1 text-[10px] text-text3">
          <summary className="cursor-pointer select-none">
            Versão das regras
          </summary>
          <p className="mt-1 break-all font-mono">
            {item.fiscalRuleVersionId ?? '—'}
          </p>
        </details>
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            className="px-3 text-xs"
            disabled={aiLocked || classifying}
            data-testid={`classify-${item.id}`}
            onClick={onClassify}
          >
            Classificar com IA
          </Button>
          <Button
            type="button"
            variant="primary"
            className="px-3 text-xs"
            disabled={aiLocked}
            data-testid={`approve-${item.id}`}
            onClick={onApprove}
          >
            Aprovar
          </Button>
        </div>
      </td>
    </tr>
  );
}
