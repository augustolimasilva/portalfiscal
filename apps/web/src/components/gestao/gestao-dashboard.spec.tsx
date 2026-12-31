import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

vi.mock('@/lib/api/tenants', () => ({
  tenantsApi: {
    overview: vi.fn(async () => ({
      clientsCount: 3,
      usersCount: 2,
      openFindings: 5,
    })),
    listUsers: vi.fn(async () => ({
      data: [
        {
          id: 'a1',
          email: 'analista@ex.com',
          name: 'Ana',
          role: 'FISCAL_ANALYST',
          active: true,
          emailVerifiedAt: '2026-01-01',
          inviteExpiresAt: null,
          lastLoginAt: null,
          createdAt: '2026-01-01',
          invitePending: false,
        },
      ],
    })),
    updateSettings: vi.fn(),
  },
}));

vi.mock('@/lib/api/pareto', () => ({
  paretoApi: {
    summary: vi.fn(async () => ({
      competence: '2026-12',
      totalRiskBrl: '48250.90',
      totalInvoicesAudited: 12,
      criticalCount: 2,
      top80PercentClients: [
        {
          clientId: 'c1',
          cnpj: '12345678000199',
          razaoSocial: 'Cliente A',
          riskBrl: '40000.00',
          cumulativeRiskPercent: 82.9,
          semaphore: 'RED',
          openFindingsCount: 3,
        },
        {
          clientId: 'c2',
          cnpj: '98765432000111',
          razaoSocial: 'Cliente B',
          riskBrl: '8250.90',
          cumulativeRiskPercent: 100,
          semaphore: 'AMBER',
          openFindingsCount: 2,
        },
      ],
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        cclasstribDate: '2026-01-01',
        siscomexNcmDate: '2026-01-01',
        disclaimer: 'disclaimer-test',
      },
    })),
  },
}));

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    list: vi.fn(async () => ({
      data: [],
      meta: { page: 1, pageSize: 100, total: 0, totalPages: 1 },
    })),
  },
}));

import type { AuthMeResponse } from '@/lib/api/types';

import { GestaoDashboard } from './gestao-dashboard';

const me: AuthMeResponse = {
  user: {
    id: 'u1',
    name: 'Dono',
    email: 'dono@ex.com',
    role: 'TENANT_OWNER',
    totpEnabled: false,
  },
  tenant: {
    id: 't1',
    name: 'Escritório Demo',
    cnpj: '12345678000199',
    status: 'ACTIVE',
    openQueueEnabled: false,
    planCode: 'PRO',
  },
  quotas: {
    clientsUsed: 3,
    clientsMax: 20,
    xmlsMonthUsed: 10,
    xmlsMonthMax: 5000,
    aiCreditsUsed: 2,
    aiCreditsMax: 100,
  },
};

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe('GestaoDashboard (#21)', () => {
  it('exibe KPIs de risco, semáforo e atalhos com competência', async () => {
    renderWithQuery(<GestaoDashboard me={me} />);

    await waitFor(() => {
      expect(screen.getByText(/R\$ em risco/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/48\.250,90/)).toBeInTheDocument();
    expect(screen.getByText('Clientes em alto risco')).toBeInTheDocument();
    expect(screen.getByText('Clientes em médio risco')).toBeInTheDocument();
    expect(screen.getByText('Clientes em baixo risco')).toBeInTheDocument();

    const clientes = screen.getByRole('link', { name: /Ir para Clientes/i });
    const prioridades = screen.getByRole('link', {
      name: /Abrir Prioridades/i,
    });
    expect(clientes.getAttribute('href')).toMatch(/competence=/);
    expect(prioridades.getAttribute('href')).toMatch(/\/app\/prioridades/);
    expect(document.getElementById('competence')).toHaveAttribute(
      'type',
      'month',
    );
  });
});
