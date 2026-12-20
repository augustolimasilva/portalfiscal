import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    listAssignments: vi.fn(),
    assign: vi.fn(),
    unassign: vi.fn(),
  },
}));

import { clientsApi } from '@/lib/api/clients';
import type {
  ClientAssignment,
  ClientRecord,
  TenantUserRow,
} from '@/lib/api/types-fiscal';

import { AssignmentsModal } from './assignments-modal';

const client: ClientRecord = {
  id: 'c1',
  tenantId: 't1',
  cnpj: '12345678000199',
  razaoSocial: 'Cliente Demo',
  nomeFantasia: null,
  establishmentType: 'MATRIZ',
  taxRegime: 'LUCRO_REAL',
  cnaePrincipal: null,
  uf: 'SP',
  contactName: null,
  contactEmail: null,
  contactWhatsapp: null,
  whatsappOptInAt: null,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const ana: TenantUserRow = {
  id: 'a1',
  email: 'ana@ex.com',
  name: 'Ana',
  role: 'FISCAL_ANALYST',
  active: true,
  emailVerifiedAt: '2026-01-01',
  inviteExpiresAt: null,
  lastLoginAt: null,
  createdAt: '2026-01-01',
  invitePending: false,
};

const bruno: TenantUserRow = {
  id: 'a2',
  email: 'bruno@ex.com',
  name: 'Bruno',
  role: 'FISCAL_ANALYST',
  active: true,
  emailVerifiedAt: '2026-01-01',
  inviteExpiresAt: null,
  lastLoginAt: null,
  createdAt: '2026-01-01',
  invitePending: false,
};

const assignmentAna: ClientAssignment = {
  id: 'asg1',
  tenantId: 't1',
  clientId: 'c1',
  userId: 'a1',
  assignedBy: 'u1',
  createdAt: '2026-01-01T00:00:00.000Z',
  analyst: {
    id: 'a1',
    name: 'Ana',
    email: 'ana@ex.com',
    role: 'FISCAL_ANALYST',
  },
};

function withQuery(ui: ReactNode, queryClient: QueryClient) {
  return <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>;
}

function renderModal(
  props: Partial<{
    clients: ClientRecord[];
    users: TenantUserRow[];
    readOnly: boolean;
  }> = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    withQuery(
      <AssignmentsModal
        open
        onClose={() => undefined}
        tenantId="t1"
        clients={props.clients ?? [client]}
        users={props.users ?? [ana, bruno]}
        readOnly={props.readOnly ?? false}
      />,
      queryClient,
    ),
  );
  return queryClient;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AssignmentsModal (#21 review)', () => {
  it('inicializa com clientId || clients[0]?.id após o carregamento da carteira', async () => {
    vi.mocked(clientsApi.listAssignments).mockResolvedValue([assignmentAna]);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = render(
      withQuery(
        <AssignmentsModal
          open
          onClose={() => undefined}
          tenantId="t1"
          clients={[]}
          users={[ana]}
          readOnly={false}
        />,
        queryClient,
      ),
    );

    expect(clientsApi.listAssignments).not.toHaveBeenCalled();

    rerender(
      withQuery(
        <AssignmentsModal
          open
          onClose={() => undefined}
          tenantId="t1"
          clients={[client]}
          users={[ana]}
          readOnly={false}
        />,
        queryClient,
      ),
    );

    await waitFor(() => {
      expect(clientsApi.listAssignments).toHaveBeenCalledWith(
        'c1',
        expect.anything(),
      );
    });
  });

  it('lista analistas já atribuídos a partir do array puro da API', async () => {
    vi.mocked(clientsApi.listAssignments).mockResolvedValue([assignmentAna]);

    renderModal();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remover' })).toBeInTheDocument();
    });

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('Bruno')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remover' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Atribuir' })).toBeEnabled();
  });

  it('atribui analista ainda não vinculado', async () => {
    vi.mocked(clientsApi.listAssignments)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([assignmentAna]);
    vi.mocked(clientsApi.assign).mockResolvedValue(assignmentAna);

    renderModal({ users: [ana] });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Atribuir' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Atribuir' }));

    await waitFor(() => {
      expect(clientsApi.assign).toHaveBeenCalledWith('c1', 'a1');
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remover' })).toBeInTheDocument();
    });
  });

  it('remove analista já atribuído', async () => {
    vi.mocked(clientsApi.listAssignments)
      .mockResolvedValueOnce([assignmentAna])
      .mockResolvedValueOnce([]);
    vi.mocked(clientsApi.unassign).mockResolvedValue({ ok: true });

    renderModal({ users: [ana] });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remover' })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));

    await waitFor(() => {
      expect(clientsApi.unassign).toHaveBeenCalledWith('c1', 'a1');
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Atribuir' })).toBeInTheDocument();
    });
  });
});
