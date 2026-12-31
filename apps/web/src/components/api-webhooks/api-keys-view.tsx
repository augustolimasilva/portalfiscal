'use client';

import {
  createApiKeyRequestSchema,
  type ApiKeyScope,
} from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { API_KEY_SCOPES, formatApiKeyScopes } from '@/lib/api-keys-ui';
import { apiKeysApi, type ApiKeyRow } from '@/lib/api/api-keys';
import { queryKeys } from '@/lib/api/query-keys';
import { isApiError, type AuthMeResponse } from '@/lib/api/types';
import {
  API_KEYS_CREATE_BLOCKED_MESSAGE,
  IMPERSONATION_BILLING_MESSAGE,
  apiKeysBlockedMessage,
} from '@/lib/billing-ui';
import { formatIsoDateTime } from '@/lib/format';

type ApiKeysViewProps = {
  me: AuthMeResponse;
};

export function ApiKeysView({ me }: ApiKeysViewProps) {
  const queryClient = useQueryClient();
  const nameId = useId();
  const impersonating = Boolean(me.impersonation);
  /** Fail-closed: ausência de accessLevel trata como BLOCKED (não libera criação). */
  const access = me.tenant.accessLevel ?? 'BLOCKED';
  /** PAST_DUE e trial expirado vêm como READ_ONLY; SUSPENDED/CANCELED expirado como BLOCKED. */
  const createBlocked = access === 'READ_ONLY' || access === 'BLOCKED';
  const integrationsBlocked = access === 'BLOCKED';

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiKeyScope[]>(['audits:read']);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<unknown>(null);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: queryKeys.apiKeys(me.tenant.id),
    queryFn: ({ signal }) => apiKeysApi.list({ pageSize: 50, signal }),
    enabled: !impersonating && !integrationsBlocked,
  });

  const createMutation = useMutation({
    mutationFn: apiKeysApi.create,
    onSuccess: (result) => {
      setCreatedKey(result.apiKey);
      setCopied(false);
      setName('');
      setScopes(['audits:read']);
      setActionError(null);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.apiKeys(me.tenant.id),
      });
    },
    onError: (error) => {
      if (isApiError(error) && error.code === 'IMPERSONATION_READ_ONLY') {
        setActionError(null);
        return;
      }
      setActionError(error);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiKeysApi.revoke(id),
    onSuccess: () => {
      setRevokeTarget(null);
      setToast('Chave revogada.');
      void queryClient.invalidateQueries({
        queryKey: queryKeys.apiKeys(me.tenant.id),
      });
    },
    onError: (error) => {
      setActionError(error);
      setRevokeTarget(null);
    },
  });

  if (impersonating) {
    return (
      <div className="space-y-4" data-testid="api-keys-impersonation-blocked">
        <h1 className="text-2xl font-semibold text-text">API Keys</h1>
        <div
          role="status"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-3 text-sm text-text"
        >
          {IMPERSONATION_BILLING_MESSAGE}
        </div>
      </div>
    );
  }

  if (integrationsBlocked) {
    return (
      <div
        className="mx-auto max-w-5xl space-y-6"
        data-testid="api-keys-blocked"
      >
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">API Keys</h1>
          <p className="text-sm text-text2">
            Crie e revogue chaves de acesso à API pública do PortalFiscal.
          </p>
        </div>
        <div
          role="status"
          className="space-y-4 rounded-xl border border-amber bg-[color:var(--amber-soft)] p-4"
        >
          <p className="text-sm leading-relaxed text-text">
            {apiKeysBlockedMessage(me.tenant.status)}
          </p>
          <Link
            href="/app/plano"
            className="inline-flex min-h-touch items-center justify-center rounded-md bg-amber px-4 text-sm font-semibold text-bg"
          >
            Ir para o plano
          </Link>
        </div>
      </div>
    );
  }

  function toggleScope(scope: ApiKeyScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  }

  function onCreate() {
    setActionError(null);
    setFieldErrors({});
    const parsed = createApiKeyRequestSchema.safeParse({ name, scopes });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'name');
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }
    createMutation.mutate(parsed.data);
  }

  async function copyCreatedKey() {
    if (!createdKey) return;
    try {
      await navigator.clipboard.writeText(createdKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6" data-testid="api-keys-view">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">API Keys</h1>
        <p className="text-sm text-text2">
          Crie e revogue chaves de acesso à API pública do PortalFiscal. Webhooks
          ficam para uma etapa futura.
        </p>
      </div>

      {toast ? (
        <p
          role="status"
          className="rounded-md border border-emerald bg-surface2 px-3 py-2 text-sm text-emerald"
        >
          {toast}
        </p>
      ) : null}

      <AuthErrorBanner error={actionError} />

      <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-lg font-semibold text-text">Nova chave</h2>
        {createBlocked ? (
          <p
            role="status"
            className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-text"
            data-testid="api-keys-create-blocked"
          >
            {API_KEYS_CREATE_BLOCKED_MESSAGE}
          </p>
        ) : (
          <div className="space-y-4">
            <FormField label="Nome" htmlFor={nameId} error={fieldErrors.name}>
              <TextInput
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Integração ERP"
                maxLength={80}
              />
            </FormField>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-text">Escopos</legend>
              {fieldErrors.scopes ? (
                <p className="text-xs text-[color:var(--red)]" role="alert">
                  {fieldErrors.scopes}
                </p>
              ) : null}
              <div className="space-y-2">
                {API_KEY_SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="flex min-h-touch items-center gap-3 rounded-md border border-border bg-surface2 px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-[color:var(--emerald)]"
                      checked={scopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                    />
                    <span>{formatApiKeyScopes([scope])}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Button
              type="button"
              disabled={createMutation.isPending}
              onClick={onCreate}
            >
              {createMutation.isPending ? 'Criando…' : 'Criar chave'}
            </Button>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-lg font-semibold text-text">Chaves do escritório</h2>
        {listQuery.isLoading ? (
          <LoadingBlock label="Carregando chaves…" />
        ) : listQuery.isError ? (
          <div className="space-y-3">
            <AuthErrorBanner
              error={
                isApiError(listQuery.error) &&
                listQuery.error.code === 'IMPERSONATION_READ_ONLY'
                  ? {
                      ...listQuery.error,
                      message: IMPERSONATION_BILLING_MESSAGE,
                    }
                  : listQuery.error
              }
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => void listQuery.refetch()}
            >
              Tentar novamente
            </Button>
          </div>
        ) : (listQuery.data?.data.length ?? 0) === 0 ? (
          <EmptyBlock
            title="Nenhuma chave de acesso criada."
            description="Crie uma chave para integrar o sistema do escritório à API do PortalFiscal."
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto laptop:block">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-border text-text2">
                  <tr>
                    <th className="px-2 py-2 font-medium">Nome</th>
                    <th className="px-2 py-2 font-medium">Prefixo</th>
                    <th className="px-2 py-2 font-medium">Escopos</th>
                    <th className="px-2 py-2 font-medium">Último uso</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {(listQuery.data?.data ?? []).map((key) => (
                    <tr key={key.id} className="border-b border-border/60">
                      <td className="px-2 py-2">{key.name}</td>
                      <td className="px-2 py-2 font-mono text-xs">{key.keyPrefix}</td>
                      <td className="px-2 py-2 text-text2">
                        {formatApiKeyScopes(key.scopes)}
                      </td>
                      <td className="px-2 py-2 font-mono text-xs tabular-nums">
                        {key.lastUsedAt
                          ? formatIsoDateTime(key.lastUsedAt)
                          : 'Nunca usada'}
                      </td>
                      <td className="px-2 py-2">
                        {key.revokedAt ? 'Revogada' : 'Ativa'}
                      </td>
                      <td className="px-2 py-2">
                        {key.revokedAt ? null : (
                          <Button
                            type="button"
                            variant="danger"
                            className="px-3"
                            onClick={() => setRevokeTarget(key)}
                          >
                            Revogar
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 laptop:hidden">
              {(listQuery.data?.data ?? []).map((key) => (
                <li
                  key={key.id}
                  className="space-y-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
                >
                  <p className="font-medium text-text">{key.name}</p>
                  <p className="font-mono text-xs text-text3">{key.keyPrefix}</p>
                  <p className="text-text2">{formatApiKeyScopes(key.scopes)}</p>
                  <p className="font-mono text-xs tabular-nums text-text3">
                    {key.lastUsedAt
                      ? formatIsoDateTime(key.lastUsedAt)
                      : 'Nunca usada'}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span>{key.revokedAt ? 'Revogada' : 'Ativa'}</span>
                    {key.revokedAt ? null : (
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => setRevokeTarget(key)}
                      >
                        Revogar
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {createdKey ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="created-key-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
          data-testid="api-key-created-modal"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4 shadow-brand">
            <h2 id="created-key-title" className="text-lg font-semibold text-text">
              Chave de acesso criada
            </h2>
            <p className="text-sm text-text2">
              Copie e guarde esta chave agora. Por segurança, ela não será
              exibida novamente.
            </p>
            <p className="break-all rounded-md border border-border bg-surface2 px-3 py-3 font-mono text-xs text-text">
              {createdKey}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" onClick={() => void copyCreatedKey()}>
                {copied ? 'Chave copiada' : 'Copiar chave'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setCreatedKey(null);
                  setCopied(false);
                }}
              >
                Já copiei, fechar
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {revokeTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="revoke-key-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4 shadow-brand">
            <h2 id="revoke-key-title" className="text-lg font-semibold text-text">
              Revogar chave
            </h2>
            <p className="text-sm text-text2">
              Revogar a chave &quot;{revokeTarget.name}&quot;? Os sistemas que usam
              esta chave deixam de ter acesso. Esta ação não pode ser desfeita.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="danger"
                disabled={revokeMutation.isPending}
                onClick={() => revokeMutation.mutate(revokeTarget.id)}
              >
                {revokeMutation.isPending ? 'Revogando…' : 'Revogar chave'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={revokeMutation.isPending}
                onClick={() => setRevokeTarget(null)}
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
