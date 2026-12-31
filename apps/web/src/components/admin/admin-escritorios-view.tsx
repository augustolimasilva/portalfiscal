'use client';

import { startImpersonationRequestSchema } from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import {
  canImpersonate,
  canManageCatalog,
  canManageTenantPlan,
} from '@/lib/admin-nav';
import {
  adminApi,
  type AdminPlanRow,
  type AdminTenantRow,
} from '@/lib/api/admin';
import { impersonationApi } from '@/lib/api/auth';
import { queryKeys } from '@/lib/api/query-keys';
import type { PlatformMeResponse } from '@/lib/api/types';
import {
  previewCanceledReactivation,
  previewSuspendedReactivation,
  type ReactivationPreview,
} from '@/lib/admin-ui';
import {
  formatCentsBrl,
  isTrialExpired,
  tenantStatusLabel,
} from '@/lib/billing-ui';
import { formatCnpj, formatIsoDate } from '@/lib/format';

type AdminEscritoriosViewProps = {
  me: PlatformMeResponse;
};

type StatusConfirm =
  | { kind: 'suspend' }
  | { kind: 'reactivate-suspended'; preview: ReactivationPreview }
  | { kind: 'reactivate-canceled'; preview: ReactivationPreview };

export function AdminEscritoriosView({ me }: AdminEscritoriosViewProps) {
  const queryClient = useQueryClient();
  const managePlan = canManageTenantPlan(me.user.role);
  const manageCatalog = canManageCatalog(me.user.role);
  const impersonateOk = canImpersonate(me.user.role);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [editTenant, setEditTenant] = useState<AdminTenantRow | null>(null);
  const [reason, setReason] = useState('');
  const [maxClients, setMaxClients] = useState('');
  const [maxXmls, setMaxXmls] = useState('');
  const [maxAi, setMaxAi] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [statusConfirm, setStatusConfirm] = useState<StatusConfirm | null>(
    null,
  );
  const [impersonateTenant, setImpersonateTenant] =
    useState<AdminTenantRow | null>(null);
  const [impersonateReason, setImpersonateReason] = useState('');
  const [impersonateStarted, setImpersonateStarted] = useState<{
    tenantName: string;
    expiresAt: string;
  } | null>(null);

  const [newPlan, setNewPlan] = useState({
    code: '',
    name: '',
    priceCents: '9900',
    maxClients: '10',
    maxXmlsMonth: '1000',
    maxAiCredits: '500',
  });

  const tenantsQuery = useQuery({
    queryKey: queryKeys.adminTenants({ search, status, page: 1 }),
    queryFn: ({ signal }) =>
      adminApi.listTenants({
        search: search || undefined,
        status: status || undefined,
        pageSize: 50,
        signal,
      }),
  });

  const plansQuery = useQuery({
    queryKey: queryKeys.adminPlans(true),
    queryFn: ({ signal }) => adminApi.listPlans(true, signal),
    enabled: manageCatalog || managePlan,
  });

  const patchMutation = useMutation({
    mutationFn: (input: {
      tenantId: string;
      body: Parameters<typeof adminApi.patchTenantPlan>[1];
    }) => adminApi.patchTenantPlan(input.tenantId, input.body),
    onSuccess: () => {
      setEditTenant(null);
      setStatusConfirm(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-tenants'] });
    },
    onError: (error) => setActionError(error),
  });

  const createPlanMutation = useMutation({
    mutationFn: adminApi.createPlan,
    onSuccess: () => {
      setActionError(null);
      setNewPlan({
        code: '',
        name: '',
        priceCents: '9900',
        maxClients: '10',
        maxXmlsMonth: '1000',
        maxAiCredits: '500',
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-plans'] });
    },
    onError: (error) => setActionError(error),
  });

  const togglePlanMutation = useMutation({
    mutationFn: (plan: AdminPlanRow) =>
      plan.active
        ? adminApi.deactivatePlan(plan.id)
        : adminApi.activatePlan(plan.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-plans'] });
    },
    onError: (error) => setActionError(error),
  });

  const impersonateMutation = useMutation({
    mutationFn: (input: { tenantId: string; reason: string }) =>
      impersonationApi.start(input.tenantId, {
        reason: input.reason,
        mode: 'READ_ONLY',
      }),
    onSuccess: (result) => {
      setImpersonateTenant(null);
      setImpersonateStarted({
        tenantName: result.tenantName,
        expiresAt: result.expiresAt,
      });
    },
    onError: (error) => setActionError(error),
  });

  function openEdit(tenant: AdminTenantRow) {
    setEditTenant(tenant);
    setReason('');
    setPlanCode(tenant.plan.code);
    setMaxClients(String(tenant.effectiveLimits.maxClients));
    setMaxXmls(String(tenant.effectiveLimits.maxXmlsMonth));
    setMaxAi(String(tenant.effectiveLimits.maxAiCredits));
    setStatusConfirm(null);
    setActionError(null);
  }

  function requireReason(): boolean {
    if (reason.trim().length >= 10) return true;
    setActionError({
      code: 'VALIDATION_FAILED',
      message: 'Informe um motivo com pelo menos 10 caracteres.',
      correlationId: 'client',
      status: 400,
    });
    return false;
  }

  function submitOverride(extra?: {
    status?: 'SUSPENDED' | 'ACTIVE' | 'PAST_DUE' | 'TRIAL';
    clearLimits?: boolean;
  }) {
    if (!editTenant) return;
    if (!requireReason()) return;
    const body: Parameters<typeof adminApi.patchTenantPlan>[1] = {
      reason: reason.trim(),
    };
    if (planCode && planCode !== editTenant.plan.code) {
      body.planCode = planCode;
    }
    if (extra?.clearLimits) {
      body.limits = null;
    } else if (maxClients || maxXmls || maxAi) {
      body.limits = {
        ...(maxClients ? { maxClients: Number(maxClients) } : {}),
        ...(maxXmls ? { maxXmlsMonth: Number(maxXmls) } : {}),
        ...(maxAi ? { maxAiCredits: Number(maxAi) } : {}),
      };
    }
    if (extra?.status) body.status = extra.status;
    setStatusConfirm(null);
    patchMutation.mutate({ tenantId: editTenant.id, body });
  }

  function askSuspend() {
    if (!editTenant) return;
    if (!requireReason()) return;
    setActionError(null);
    setStatusConfirm({ kind: 'suspend' });
  }

  function askReactivateSuspended() {
    if (!editTenant) return;
    if (!requireReason()) return;
    setActionError(null);
    setStatusConfirm({
      kind: 'reactivate-suspended',
      preview: previewSuspendedReactivation(editTenant.subscription?.status),
    });
  }

  function askReactivateCanceled() {
    if (!editTenant) return;
    if (!requireReason()) return;
    setActionError(null);
    setStatusConfirm({
      kind: 'reactivate-canceled',
      preview: previewCanceledReactivation(editTenant.subscription?.status),
    });
  }

  function confirmStatusAction() {
    if (!statusConfirm) return;
    if (statusConfirm.kind === 'suspend') {
      submitOverride({ status: 'SUSPENDED' });
      return;
    }
    // Backend calcula o destino; a tela envia ACTIVE só como pedido de reativação.
    submitOverride({ status: 'ACTIVE' });
  }

  return (
    <div className="space-y-6" data-testid="admin-escritorios">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Escritórios</h1>
        <p className="text-sm text-text2">
          Lista de tenants com plano, status e uso vs. limites efetivos.
        </p>
      </div>

      <AuthErrorBanner error={actionError} />

      {impersonateStarted ? (
        <div className="space-y-3 rounded-md border border-amber bg-[color:var(--amber-soft)] p-3">
          <p className="text-sm text-text">
            Sessão ativa em <strong>{impersonateStarted.tenantName}</strong>{' '}
            até{' '}
            <span className="font-mono">
              {new Date(impersonateStarted.expiresAt).toLocaleString('pt-BR')}
            </span>
            .
          </p>
          <Link
            href="/app"
            className="inline-flex min-h-touch items-center justify-center rounded-md bg-amber px-4 text-sm font-semibold text-bg"
          >
            Abrir portal do escritório
          </Link>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 tablet:flex-row">
        <TextInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nome, slug ou CNPJ"
          aria-label="Buscar escritórios"
        />
        <select
          className="min-h-touch rounded-md border border-border bg-surface2 px-3 text-sm text-text"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          aria-label="Filtrar por status"
        >
          <option value="">Todos os status</option>
          <option value="TRIAL">Período de teste</option>
          <option value="ACTIVE">Ativo</option>
          <option value="PAST_DUE">Pagamento em atraso</option>
          <option value="SUSPENDED">Suspenso</option>
          <option value="CANCELED">Assinatura cancelada</option>
        </select>
      </div>

      {tenantsQuery.isLoading ? (
        <LoadingBlock label="Carregando escritórios…" />
      ) : tenantsQuery.isError ? (
        <div className="space-y-3">
          <AuthErrorBanner error={tenantsQuery.error} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void tenantsQuery.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      ) : (tenantsQuery.data?.data.length ?? 0) === 0 ? (
        <EmptyBlock
          title="Nenhum escritório encontrado."
          description="Ajuste os filtros ou aguarde novos cadastros."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto laptop:block">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-border text-text2">
                <tr>
                  <th className="px-2 py-2 font-medium">Escritório</th>
                  <th className="px-2 py-2 font-medium">Plano</th>
                  <th className="px-2 py-2 font-medium">Status</th>
                  <th className="px-2 py-2 font-medium">Uso</th>
                  <th className="px-2 py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {(tenantsQuery.data?.data ?? []).map((tenant) => (
                  <tr key={tenant.id} className="border-b border-border/60">
                    <td className="px-2 py-2">
                      <p className="font-medium text-text">{tenant.name}</p>
                      <p className="font-mono text-xs text-text3">
                        {formatCnpj(tenant.cnpj)}
                      </p>
                    </td>
                    <td className="px-2 py-2">
                      {tenant.plan.name}
                      <span className="block font-mono text-xs text-text3">
                        {formatCentsBrl(tenant.plan.priceCents)}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      {tenantStatusLabel(tenant.status, {
                        trialExpired: isTrialExpired(
                          tenant.status,
                          tenant.trialEndsAt,
                        ),
                      })}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs tabular-nums text-text2">
                      {tenant.usage.clients}/
                      {tenant.effectiveLimits.maxClients} CNPJs ·{' '}
                      {tenant.usage.xmlsMonth}/
                      {tenant.effectiveLimits.maxXmlsMonth} XMLs ·{' '}
                      {tenant.usage.aiCreditsMonth}/
                      {tenant.effectiveLimits.maxAiCredits} IA
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-2">
                        {managePlan ? (
                          <Button
                            type="button"
                            variant="secondary"
                            className="px-3"
                            onClick={() => openEdit(tenant)}
                          >
                            Gerenciar
                          </Button>
                        ) : null}
                        {impersonateOk ? (
                          <Button
                            type="button"
                            variant="amber"
                            className="px-3"
                            onClick={() => {
                              setImpersonateTenant(tenant);
                              setImpersonateReason('');
                            }}
                          >
                            Impersonar
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 laptop:hidden">
            {(tenantsQuery.data?.data ?? []).map((tenant) => (
              <li
                key={tenant.id}
                className="space-y-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
              >
                <p className="font-medium">{tenant.name}</p>
                <p className="font-mono text-xs text-text3">
                  {formatCnpj(tenant.cnpj)}
                </p>
                <p>
                  {tenant.plan.name} ·{' '}
                  {tenantStatusLabel(tenant.status, {
                    trialExpired: isTrialExpired(
                      tenant.status,
                      tenant.trialEndsAt,
                    ),
                  })}
                </p>
                <p className="font-mono text-xs tabular-nums text-text2">
                  {tenant.usage.clients}/
                  {tenant.effectiveLimits.maxClients} CNPJs
                </p>
                <div className="flex flex-wrap gap-2">
                  {managePlan ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => openEdit(tenant)}
                    >
                      Gerenciar
                    </Button>
                  ) : null}
                  {impersonateOk ? (
                    <Button
                      type="button"
                      variant="amber"
                      onClick={() => {
                        setImpersonateTenant(tenant);
                        setImpersonateReason('');
                      }}
                    >
                      Impersonar
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {manageCatalog ? (
        <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold text-text">Catálogo de planos</h2>
          {plansQuery.isLoading ? (
            <LoadingBlock label="Carregando planos…" />
          ) : (
            <ul className="space-y-2">
              {(plansQuery.data?.data ?? []).map((plan) => (
                <li
                  key={plan.id}
                  className="flex flex-col gap-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium text-text">
                      {plan.name}{' '}
                      <span className="font-mono text-xs text-text3">
                        ({plan.code})
                      </span>
                    </p>
                    <p className="font-mono text-xs text-text2">
                      {formatCentsBrl(plan.priceCents)} · {plan.maxClients}{' '}
                      CNPJs · {plan.maxXmlsMonth} XMLs · {plan.maxAiCredits} IA
                      · {plan.active ? 'Ativo' : 'Inativo'} · {plan.tenantsCount}{' '}
                      escritórios
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => togglePlanMutation.mutate(plan)}
                  >
                    {plan.active ? 'Desativar' : 'Ativar'}
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid gap-3 tablet:grid-cols-2">
            <FormField label="Código" htmlFor="plan-code">
              <TextInput
                id="plan-code"
                value={newPlan.code}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, code: e.target.value }))
                }
              />
            </FormField>
            <FormField label="Nome" htmlFor="plan-name">
              <TextInput
                id="plan-name"
                value={newPlan.name}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, name: e.target.value }))
                }
              />
            </FormField>
            <FormField label="Preço (centavos)" htmlFor="plan-price">
              <TextInput
                id="plan-price"
                mono
                value={newPlan.priceCents}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, priceCents: e.target.value }))
                }
              />
            </FormField>
            <FormField label="CNPJs" htmlFor="plan-clients">
              <TextInput
                id="plan-clients"
                mono
                value={newPlan.maxClients}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, maxClients: e.target.value }))
                }
              />
            </FormField>
            <FormField label="XMLs/mês" htmlFor="plan-xmls">
              <TextInput
                id="plan-xmls"
                mono
                value={newPlan.maxXmlsMonth}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, maxXmlsMonth: e.target.value }))
                }
              />
            </FormField>
            <FormField label="Créditos IA" htmlFor="plan-ai">
              <TextInput
                id="plan-ai"
                mono
                value={newPlan.maxAiCredits}
                onChange={(e) =>
                  setNewPlan((p) => ({ ...p, maxAiCredits: e.target.value }))
                }
              />
            </FormField>
          </div>
          <Button
            type="button"
            disabled={createPlanMutation.isPending}
            onClick={() =>
              createPlanMutation.mutate({
                code: newPlan.code.trim(),
                name: newPlan.name.trim(),
                priceCents: Number(newPlan.priceCents),
                maxClients: Number(newPlan.maxClients),
                maxXmlsMonth: Number(newPlan.maxXmlsMonth),
                maxAiCredits: Number(newPlan.maxAiCredits),
                active: true,
              })
            }
          >
            Criar plano
          </Button>
        </section>
      ) : null}

      {editTenant ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4">
            <h2 className="text-lg font-semibold text-text">
              Gerenciar {editTenant.name}
            </h2>
            <FormField label="Código do plano" htmlFor="edit-plan">
              <TextInput
                id="edit-plan"
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
              />
            </FormField>
            <div className="grid gap-3 tablet:grid-cols-3">
              <FormField label="CNPJs" htmlFor="ov-clients">
                <TextInput
                  id="ov-clients"
                  mono
                  value={maxClients}
                  onChange={(e) => setMaxClients(e.target.value)}
                />
              </FormField>
              <FormField label="XMLs" htmlFor="ov-xmls">
                <TextInput
                  id="ov-xmls"
                  mono
                  value={maxXmls}
                  onChange={(e) => setMaxXmls(e.target.value)}
                />
              </FormField>
              <FormField label="IA" htmlFor="ov-ai">
                <TextInput
                  id="ov-ai"
                  mono
                  value={maxAi}
                  onChange={(e) => setMaxAi(e.target.value)}
                />
              </FormField>
            </div>
            <FormField label="Motivo (mín. 10 caracteres)" htmlFor="ov-reason">
              <TextInput
                id="ov-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={patchMutation.isPending || statusConfirm != null}
                onClick={() => submitOverride()}
              >
                Salvar override
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={patchMutation.isPending || statusConfirm != null}
                onClick={() => submitOverride({ clearLimits: true })}
              >
                Remover override
              </Button>
              {editTenant.status === 'SUSPENDED' ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={patchMutation.isPending || statusConfirm != null}
                  onClick={askReactivateSuspended}
                >
                  Reativar
                </Button>
              ) : null}
              {editTenant.status === 'CANCELED' ? (
                <Button
                  type="button"
                  variant="primary"
                  disabled={patchMutation.isPending || statusConfirm != null}
                  onClick={askReactivateCanceled}
                >
                  Reativar cancelado
                </Button>
              ) : null}
              {editTenant.status === 'TRIAL' ||
              editTenant.status === 'ACTIVE' ||
              editTenant.status === 'PAST_DUE' ? (
                <Button
                  type="button"
                  variant="danger"
                  disabled={patchMutation.isPending || statusConfirm != null}
                  onClick={askSuspend}
                >
                  Suspender
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setStatusConfirm(null);
                  setEditTenant(null);
                }}
              >
                Fechar
              </Button>
            </div>
            {editTenant.status === 'CANCELED' ? (
              <p className="text-xs text-text3">
                Reativação de assinatura cancelada: mesmo fluxo de troca de
                plano (só PLATFORM_SUPER_ADMIN), com motivo obrigatório e
                confirmação do status resultante. Não cria cobrança no Asaas.
                Fim do período:{' '}
                {formatIsoDate(editTenant.subscription?.currentPeriodEnd)}.
                {editTenant.requiresNewCheckout
                  ? ' O Dono precisará de um novo checkout em /app/plano.'
                  : null}
              </p>
            ) : null}
            {statusConfirm ? (
              <div
                className="space-y-3 rounded-md border border-amber bg-[color:var(--amber-soft)] p-3"
                data-testid="admin-status-confirm"
              >
                <p className="text-sm font-medium text-text">
                  {statusConfirm.kind === 'suspend'
                    ? 'Confirmar suspensão manual?'
                    : statusConfirm.kind === 'reactivate-canceled'
                      ? 'Confirmar reativação do escritório cancelado?'
                      : 'Confirmar reativação do escritório suspenso?'}
                </p>
                {statusConfirm.kind === 'suspend' ? (
                  <p className="text-sm text-text2">
                    O escritório passa a Suspenso. Leituras e escritas ficam
                    bloqueadas (exceto plano/faturas para o Dono). Motivo
                    informado: “{reason.trim()}”.
                  </p>
                ) : (
                  <div className="space-y-2 text-sm text-text2">
                    <p>{statusConfirm.preview.summary}</p>
                    <p>{statusConfirm.preview.details}</p>
                    <p>
                      Status previsto:{' '}
                      <strong>
                        {tenantStatusLabel(statusConfirm.preview.resultingStatus)}
                      </strong>
                      {statusConfirm.preview.requiresNewCheckout
                        ? ' · Novo checkout necessário no portal do escritório.'
                        : null}
                    </p>
                    <p className="text-xs text-text3">
                      Motivo (obrigatório, vai para a auditoria): “
                      {reason.trim()}”.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={patchMutation.isPending}
                    onClick={confirmStatusAction}
                  >
                    Confirmar
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={patchMutation.isPending}
                    onClick={() => setStatusConfirm(null)}
                  >
                    Voltar
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {impersonateTenant ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4">
            <h2 className="text-lg font-semibold text-text">
              Impersonar {impersonateTenant.name}
            </h2>
            <FormField
              label="Motivo (mín. 10 caracteres)"
              htmlFor="imp-reason"
            >
              <TextInput
                id="imp-reason"
                value={impersonateReason}
                onChange={(e) => setImpersonateReason(e.target.value)}
                placeholder="Ticket #1042 - Erro lote NF-e matriz"
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={impersonateMutation.isPending}
                onClick={() => {
                  const parsed = startImpersonationRequestSchema.safeParse({
                    reason: impersonateReason.trim(),
                    mode: 'READ_ONLY',
                  });
                  if (!parsed.success) {
                    setActionError({
                      code: 'VALIDATION_FAILED',
                      message: 'Informe um motivo com pelo menos 10 caracteres.',
                      correlationId: 'client',
                      status: 400,
                    });
                    return;
                  }
                  impersonateMutation.mutate({
                    tenantId: impersonateTenant.id,
                    reason: parsed.data.reason,
                  });
                }}
              >
                Iniciar impersonação
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setImpersonateTenant(null)}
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
