'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { TextInput } from '@/components/auth/form-field';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { adminApi } from '@/lib/api/admin';
import { queryKeys } from '@/lib/api/query-keys';
import { formatIsoDateTime } from '@/lib/format';

function redactValue(key: string, value: unknown): unknown {
  if (/secret|token|password|credential|apikey|api_key|keyhash/i.test(key)) {
    return '[redacted]';
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => redactValue(String(index), item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[childKey] = redactValue(childKey, childValue);
    }
    return out;
  }
  return value;
}

function sanitizePayload(payload: unknown): string {
  if (payload == null) return '—';
  try {
    return JSON.stringify(redactValue('root', payload), null, 2);
  } catch {
    return '—';
  }
}

export function AdminAuditoriaView() {
  const [tenantId, setTenantId] = useState('');
  const [actorType, setActorType] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const query = useQuery({
    queryKey: queryKeys.adminAuditLogs({
      tenantId,
      actorType,
      action,
      from,
      to,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      adminApi.listAuditLogs({
        tenantId: tenantId || undefined,
        actorType: actorType || undefined,
        action: action || undefined,
        from: from || undefined,
        to: to || undefined,
        pageSize: 50,
        signal,
      }),
  });

  return (
    <div className="space-y-6" data-testid="admin-auditoria">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Auditoria</h1>
        <p className="text-sm text-text2">
          Trilha imutável de `audit_logs`. Sem edição, exclusão ou segredos.
        </p>
      </div>

      <div className="grid gap-2 tablet:grid-cols-2 desktop:grid-cols-5">
        <TextInput
          value={tenantId}
          onChange={(e) => setTenantId(e.target.value)}
          placeholder="Tenant UUID"
          aria-label="Filtrar por tenant"
          mono
        />
        <TextInput
          value={actorType}
          onChange={(e) => setActorType(e.target.value)}
          placeholder="actorType"
          aria-label="Filtrar por actorType"
        />
        <TextInput
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="action"
          aria-label="Filtrar por action"
        />
        <TextInput
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          placeholder="from (ISO)"
          aria-label="Filtrar from"
          mono
        />
        <TextInput
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="to (ISO)"
          aria-label="Filtrar to"
          mono
        />
      </div>

      {query.isLoading ? (
        <LoadingBlock label="Carregando auditoria…" />
      ) : query.isError ? (
        <div className="space-y-3">
          <AuthErrorBanner error={query.error} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void query.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      ) : (query.data?.data.length ?? 0) === 0 ? (
        <EmptyBlock
          title="Nenhum registro de auditoria encontrado."
          description="Ajuste os filtros para ampliar a busca."
        />
      ) : (
        <ul className="space-y-2">
          {(query.data?.data ?? []).map((row) => (
            <li
              key={row.id}
              className="space-y-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium text-text">{row.action}</p>
                <p className="font-mono text-xs tabular-nums text-text3">
                  {formatIsoDateTime(row.createdAt)}
                </p>
              </div>
              <p className="text-xs text-text2">
                {row.actorType}
                {row.actorId ? ` · ${row.actorId.slice(0, 8)}…` : ''}
                {row.tenantId ? ` · tenant ${row.tenantId.slice(0, 8)}…` : ''}
                {row.targetType ? ` · ${row.targetType}` : ''}
              </p>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-bg px-2 py-2 font-mono text-[11px] text-text3">
                {sanitizePayload(row.payloadJson)}
              </pre>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
