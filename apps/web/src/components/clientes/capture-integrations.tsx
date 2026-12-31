'use client';

import type { IntegrationProviderName } from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { integrationsApi } from '@/lib/api/integrations';
import { queryKeys } from '@/lib/api/query-keys';
import { formatIsoDateTime } from '@/lib/format';
import { captureJobStatusLabel } from '@/lib/labels-ui';

const CAPTURE_PROVIDERS: Array<{
  value: Exclude<IntegrationProviderName, 'WHATSAPP_META'>;
  label: string;
  fields: Array<{
    key: string;
    label: string;
    type?: 'password' | 'text';
    hint?: string;
  }>;
}> = [
  {
    value: 'SIEG',
    label: 'SIEG',
    fields: [
      {
        key: 'jwt',
        label: 'Token de acesso SIEG',
        type: 'password',
        hint: 'No painel da SIEG: Integrações → copie o token de acesso à API.',
      },
      { key: 'apiKey', label: 'Chave de integração', type: 'password' },
    ],
  },
  {
    value: 'QIVE',
    label: 'Qive',
    fields: [
      { key: 'apiId', label: 'Identificador', type: 'text' },
      { key: 'apiKey', label: 'Chave de integração', type: 'password' },
    ],
  },
  {
    value: 'FOCUS_NFE',
    label: 'Focus NFe',
    fields: [{ key: 'token', label: 'Chave de integração', type: 'password' }],
  },
  {
    value: 'NUVEM_FISCAL',
    label: 'Nuvem Fiscal',
    fields: [
      { key: 'clientId', label: 'Identificador do cliente', type: 'text' },
      { key: 'clientSecret', label: 'Chave de integração', type: 'password' },
    ],
  },
];

type CaptureIntegrationsProps = {
  tenantId: string;
  clientId: string | null;
  locked: boolean;
};

export function CaptureIntegrations({
  tenantId,
  clientId,
  locked,
}: CaptureIntegrationsProps) {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<
    (typeof CAPTURE_PROVIDERS)[number]['value']
  >('SIEG');
  const [label, setLabel] = useState('');
  const [credValues, setCredValues] = useState<Record<string, string>>({});
  const [formMessage, setFormMessage] = useState<string | null>(null);

  const providerMeta = useMemo(
    () => CAPTURE_PROVIDERS.find((row) => row.value === provider)!,
    [provider],
  );

  const integrationsQuery = useQuery({
    queryKey: queryKeys.integrations(tenantId),
    queryFn: ({ signal }) => integrationsApi.list(signal),
  });

  const captureJobsQuery = useQuery({
    queryKey: queryKeys.captureJobs(tenantId, {
      clientId: clientId ?? undefined,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      integrationsApi.listCaptureJobs({
        page: 1,
        pageSize: 10,
        clientId: clientId ?? undefined,
        signal,
      }),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const credentials: Record<string, string> = {};
      for (const field of providerMeta.fields) {
        const value = (credValues[field.key] ?? '').trim();
        if (!value) {
          throw new Error(`Preencha ${field.label}`);
        }
        credentials[field.key] = value;
      }
      return integrationsApi.create({
        provider,
        label: label.trim() || providerMeta.label,
        clientId: clientId ?? undefined,
        credentials,
      });
    },
    onSuccess: async () => {
      setCredValues({});
      setLabel('');
      setFormMessage('Integração salva. Credenciais não serão reexibidas.');
      await queryClient.invalidateQueries({
        queryKey: queryKeys.integrations(tenantId),
      });
    },
  });

  const syncMutation = useMutation({
    mutationFn: (credentialId: string) => integrationsApi.sync(credentialId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['capture-jobs', tenantId],
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.integrations(tenantId),
      });
    },
  });

  const captureIntegrations = (integrationsQuery.data?.data ?? []).filter(
    (row) => row.provider !== 'WHATSAPP_META',
  );

  return (
    <section
      aria-label="Integrações de captura"
      data-testid="capture-integrations"
      className="space-y-3"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
        Captura automática (SIEG / Qive / Focus / Nuvem)
      </h2>
      <p className="text-xs text-text3">
        Credenciais são cifradas no servidor (AES-256-GCM) e nunca reaparecem
        após o salvamento.
      </p>

      <AuthErrorBanner
        error={
          integrationsQuery.error ??
          captureJobsQuery.error ??
          createMutation.error ??
          syncMutation.error
        }
      />

      {formMessage ? (
        <p className="text-sm text-emerald" data-testid="capture-save-ok">
          {formMessage}
        </p>
      ) : null}

      {!locked ? (
        <form
          className="space-y-3 rounded-lg border border-border bg-surface2 p-3"
          data-testid="capture-create-form"
          onSubmit={(event) => {
            event.preventDefault();
            setFormMessage(null);
            createMutation.mutate();
          }}
        >
          <label className="block text-sm text-text2">
            Provedor
            <select
              value={provider}
              onChange={(event) => {
                setProvider(
                  event.target.value as (typeof CAPTURE_PROVIDERS)[number]['value'],
                );
                setCredValues({});
              }}
              data-testid="capture-provider"
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface3 px-3 text-sm text-text"
            >
              {CAPTURE_PROVIDERS.map((row) => (
                <option key={row.value} value={row.value}>
                  {row.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm text-text2">
            Rótulo
            <input
              type="text"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={providerMeta.label}
              data-testid="capture-label"
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface3 px-3 text-sm text-text"
            />
          </label>

          {providerMeta.fields.map((field) => (
            <label key={field.key} className="block text-sm text-text2">
              {field.label}
              <input
                type={field.type ?? 'password'}
                autoComplete="off"
                value={credValues[field.key] ?? ''}
                onChange={(event) =>
                  setCredValues((prev) => ({
                    ...prev,
                    [field.key]: event.target.value,
                  }))
                }
                data-testid={`capture-cred-${field.key}`}
                className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface3 px-3 font-mono text-sm text-text"
              />
              {field.hint ? (
                <span className="mt-1 block text-xs text-text3">{field.hint}</span>
              ) : null}
            </label>
          ))}

          <Button
            type="submit"
            disabled={createMutation.isPending || !clientId}
            data-testid="capture-save"
          >
            {createMutation.isPending ? 'Salvando…' : 'Salvar integração'}
          </Button>
          {!clientId ? (
            <p className="text-xs text-amber">
              Selecione um estabelecimento para vincular a integração.
            </p>
          ) : null}
        </form>
      ) : null}

      {integrationsQuery.isLoading ? (
        <LoadingBlock label="Carregando integrações…" />
      ) : captureIntegrations.length === 0 ? (
        <EmptyBlock
          title="Nenhuma integração de captura"
          description="Cadastre SIEG, Qive, Focus NFe ou Nuvem Fiscal para sincronizar XMLs."
        />
      ) : (
        <ul className="space-y-2" data-testid="capture-integrations-list">
          {captureIntegrations.map((row) => (
            <li
              key={row.id}
              className="rounded-md border border-border bg-surface2 px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text">
                    {row.label} · {row.provider}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-text3">
                    NSU {row.lastNsu ?? '—'}
                    {row.lastSyncedAt
                      ? ` · sync ${formatIsoDateTime(row.lastSyncedAt)}`
                      : ''}
                  </p>
                  {row.lastError ? (
                    <p className="mt-1 text-xs text-[color:var(--red)]">
                      {row.lastError}
                    </p>
                  ) : null}
                </div>
                {!locked ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={syncMutation.isPending || !row.active}
                    data-testid={`capture-sync-${row.id}`}
                    onClick={() => syncMutation.mutate(row.id)}
                  >
                    Sincronizar
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-text3">
          Histórico de capturas
        </h3>
        {captureJobsQuery.isLoading ? (
          <LoadingBlock label="Carregando capturas…" />
        ) : (captureJobsQuery.data?.data.length ?? 0) === 0 ? (
          <EmptyBlock
            title="Nenhuma captura"
            description="Dispare uma sincronização para ver o histórico."
          />
        ) : (
          <ul className="space-y-2" data-testid="capture-jobs-list">
            {(captureJobsQuery.data?.data ?? []).map((job) => (
              <li
                key={job.id}
                className="rounded-md border border-border bg-surface2 px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-text">
                    Captura · {formatIsoDateTime(job.createdAt)}
                  </p>
                  <p className="text-xs text-text2">
                    {captureJobStatusLabel(job.status)}
                  </p>
                </div>
                <p className="mt-1 font-mono text-sm tabular-nums text-text">
                  {job.docsImported ?? 0}/{job.docsFound ?? 0} importados
                </p>
                {job.errorMessage ? (
                  <p className="mt-1 text-xs text-[color:var(--red)]">
                    {job.errorMessage}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
