'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { Button } from '@/components/ui/button';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import type { ClientRecord, TenantUserRow } from '@/lib/api/types-fiscal';
import { formatCnpj } from '@/lib/format';

type AssignmentsModalProps = {
  open: boolean;
  onClose: () => void;
  tenantId: string;
  clients: ClientRecord[];
  users: TenantUserRow[];
  readOnly: boolean;
};

export function AssignmentsModal({
  open,
  onClose,
  tenantId,
  clients,
  users,
  readOnly,
}: AssignmentsModalProps) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState('');
  const activeClientId = clientId || clients[0]?.id || '';
  const analysts = users.filter(
    (user) => user.role === 'FISCAL_ANALYST' && user.active,
  );

  const assignmentsQuery = useQuery({
    queryKey: queryKeys.clientAssignments(tenantId, activeClientId),
    queryFn: ({ signal }) => clientsApi.listAssignments(activeClientId, signal),
    enabled: open && Boolean(activeClientId),
  });

  const assignMutation = useMutation({
    mutationFn: (userId: string) => clientsApi.assign(activeClientId, userId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.clientAssignments(tenantId, activeClientId),
      });
    },
  });

  const unassignMutation = useMutation({
    mutationFn: (userId: string) =>
      clientsApi.unassign(activeClientId, userId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.clientAssignments(tenantId, activeClientId),
      });
    },
  });

  if (!open) return null;

  const assignedIds = new Set(
    (assignmentsQuery.data ?? []).map((row) => row.userId),
  );
  const mutationError =
    assignMutation.error ?? unassignMutation.error ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 tablet:items-center">
      <button
        type="button"
        className="absolute inset-0 bg-black/60"
        aria-label="Fechar modal"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-border bg-bg2 shadow-brand"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold text-text">
            Atribuir estabelecimentos
          </h2>
          <Button type="button" variant="ghost" className="px-3" onClick={onClose}>
            Fechar
          </Button>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-4">
          {readOnly ? (
            <p className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber">
              Modo somente leitura — atribuições bloqueadas.
            </p>
          ) : null}

          <label className="block text-sm text-text2">
            Estabelecimento
            <select
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
              value={activeClientId}
              onChange={(event) => setClientId(event.target.value)}
            >
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {formatCnpj(client.cnpj)} — {client.razaoSocial}
                </option>
              ))}
            </select>
          </label>

          <AuthErrorBanner error={mutationError} />
          <AuthErrorBanner error={assignmentsQuery.error} />

          {assignmentsQuery.isLoading ? (
            <p className="text-sm text-text3">Carregando atribuições…</p>
          ) : (
            <ul className="space-y-2">
              {analysts.length === 0 ? (
                <li className="text-sm text-text3">
                  Nenhum analista fiscal ativo neste escritório.
                </li>
              ) : (
                analysts.map((analyst) => {
                  const assigned = assignedIds.has(analyst.id);
                  return (
                    <li
                      key={analyst.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-text">
                          {analyst.name}
                        </p>
                        <p className="truncate text-xs text-text3">
                          {analyst.email}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant={assigned ? 'danger' : 'secondary'}
                        disabled={
                          readOnly ||
                          assignMutation.isPending ||
                          unassignMutation.isPending ||
                          !activeClientId
                        }
                        onClick={() => {
                          if (assigned) {
                            unassignMutation.mutate(analyst.id);
                          } else {
                            assignMutation.mutate(analyst.id);
                          }
                        }}
                      >
                        {assigned ? 'Remover' : 'Atribuir'}
                      </Button>
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
