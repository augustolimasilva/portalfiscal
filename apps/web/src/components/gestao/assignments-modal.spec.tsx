import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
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
import type { ClientRecord, TenantUserRow } from '@/lib/api/types-fiscal';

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

const analyst: TenantUserRow = {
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

function withQuery(ui: ReactNode, client: QueryClient) {
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AssignmentsModal (#21 review)', () => {
  it('usa o primeiro cliente após o carregamento e lê o array puro da API', async () => {
    vi.mocked(clientsApi.listAssignments).mockResolvedValue([
      {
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
      },
    ]);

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
          users={[analyst]}
          readOnly={false}
        />,
        queryClient,
      ),
    );

    rerender(
      withQuery(
        <AssignmentsModal
          open
          onClose={() => undefined}
          tenantId="t1"
          clients={[client]}
          users={[analyst]}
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

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remover' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Remover' })).toBeEnabled();
  });
});
