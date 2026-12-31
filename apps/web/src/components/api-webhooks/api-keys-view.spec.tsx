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

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

const listKeys = vi.fn();
const createKey = vi.fn();
const revokeKey = vi.fn();

vi.mock('@/lib/api/api-keys', () => ({
  apiKeysApi: {
    list: (...args: unknown[]) => listKeys(...args),
    create: (...args: unknown[]) => createKey(...args),
    revoke: (...args: unknown[]) => revokeKey(...args),
  },
}));

import type { AuthMeResponse } from '@/lib/api/types';

import { ApiKeysView } from './api-keys-view';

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
    name: 'Escritório',
    cnpj: '123',
    status: 'ACTIVE',
    openQueueEnabled: false,
    planCode: 'starter',
    accessLevel: 'FULL',
  },
  quotas: {
    clientsUsed: 0,
    clientsMax: 10,
    xmlsMonthUsed: 0,
    xmlsMonthMax: 100,
    aiCreditsUsed: 0,
    aiCreditsMax: 50,
  },
};

function renderKeys(session: AuthMeResponse = me) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ApiKeysView me={session} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ApiKeysView', () => {
  it('lista chaves com escopos e status', async () => {
    listKeys.mockResolvedValue({
      data: [
        {
          id: 'k1',
          name: 'ERP',
          keyPrefix: 'fp_live_ab12',
          scopes: ['audits:read', 'audits:write'],
          rateLimitRpm: 60,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'k2',
          name: 'Antiga',
          keyPrefix: 'fp_live_zz99',
          scopes: ['classify:write'],
          rateLimitRpm: 60,
          lastUsedAt: '2026-12-10T12:00:00.000Z',
          revokedAt: '2026-12-11T12:00:00.000Z',
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      meta: { page: 1, pageSize: 50, total: 2, totalPages: 1 },
    });

    renderKeys();

    await waitFor(() => {
      expect(screen.getAllByText('ERP').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText(/Consultar auditorias/).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText('Nunca usada').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Revogada').length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: /webhooks/i })).toBeNull();
    expect(screen.queryByText(/rotacionar|reenviar entrega/i)).toBeNull();
  });

  it('abre modal de exibição única ao criar', async () => {
    listKeys.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 50, total: 0, totalPages: 1 },
    });
    createKey.mockResolvedValue({
      id: 'k3',
      name: 'Nova',
      keyPrefix: 'fp_live_new1',
      scopes: ['audits:read'],
      rateLimitRpm: 60,
      createdAt: '2026-12-31T00:00:00.000Z',
      apiKey: 'fp_live_new1_secretsecretsecret',
    });

    renderKeys();

    await waitFor(() => {
      expect(
        screen.getByText(/Nenhuma chave de acesso criada/),
      ).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('Nome'), {
      target: { value: 'Nova' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar chave' }));

    await waitFor(() => {
      expect(screen.getByTestId('api-key-created-modal')).toBeTruthy();
    });
    expect(
      screen.getByText('fp_live_new1_secretsecretsecret'),
    ).toBeTruthy();
    expect(localStorage.getItem('fp_live_new1_secretsecretsecret')).toBeNull();
  });

  it('bloqueia impersonação sem carregar chaves', () => {
    renderKeys({
      ...me,
      impersonation: {
        id: 'i1',
        platformUserName: 'Suporte',
        mode: 'DIAGNOSTIC_RETRY',
        expiresAt: '2099-01-01T00:00:00.000Z',
        reason: 'ticket-12345',
      },
    });
    expect(screen.getByTestId('api-keys-impersonation-blocked')).toBeTruthy();
    expect(listKeys).not.toHaveBeenCalled();
  });

  it('CANCELED com accessLevel FULL ainda permite criar chave (B1)', async () => {
    listKeys.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 50, total: 0, totalPages: 1 },
    });

    renderKeys({
      ...me,
      tenant: {
        ...me.tenant,
        status: 'CANCELED',
        accessLevel: 'FULL',
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Criar chave' })).toBeTruthy();
    });
    expect(screen.queryByTestId('api-keys-create-blocked')).toBeNull();
    expect(screen.queryByTestId('api-keys-blocked')).toBeNull();
    expect(listKeys).toHaveBeenCalled();
  });

  it('READ_ONLY (PAST_DUE) esconde criação e mantém lista/revogação', async () => {
    listKeys.mockResolvedValue({
      data: [
        {
          id: 'k1',
          name: 'ERP',
          keyPrefix: 'fp_live_ab12',
          scopes: ['audits:read'],
          rateLimitRpm: 60,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
    });

    renderKeys({
      ...me,
      tenant: {
        ...me.tenant,
        status: 'PAST_DUE',
        accessLevel: 'READ_ONLY',
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('api-keys-create-blocked')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Criar chave' })).toBeNull();
    await waitFor(() => {
      expect(screen.getAllByText('ERP').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByRole('button', { name: 'Revogar' }).length).toBeGreaterThan(
      0,
    );
  });

  it('BLOCKED mostra estado vazio com link ao plano sem chamar a API (O1)', () => {
    renderKeys({
      ...me,
      tenant: {
        ...me.tenant,
        status: 'SUSPENDED',
        accessLevel: 'BLOCKED',
      },
    });

    expect(screen.getByTestId('api-keys-blocked')).toBeTruthy();
    expect(
      screen.getByText(
        /Integrações indisponíveis enquanto a conta estiver suspensa/,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ir para o plano' })).toHaveAttribute(
      'href',
      '/app/plano',
    );
    expect(listKeys).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('BLOCKED com CANCELED usa mensagem de conta cancelada', () => {
    renderKeys({
      ...me,
      tenant: {
        ...me.tenant,
        status: 'CANCELED',
        accessLevel: 'BLOCKED',
      },
    });

    expect(screen.getByTestId('api-keys-blocked')).toBeTruthy();
    expect(
      screen.getByText(
        /Integrações indisponíveis enquanto a conta estiver cancelada/,
      ),
    ).toBeTruthy();
    expect(listKeys).not.toHaveBeenCalled();
  });

  it('accessLevel ausente é fail-closed (BLOCKED)', () => {
    const { accessLevel: _omit, ...tenantWithoutAccess } = me.tenant;
    renderKeys({
      ...me,
      tenant: tenantWithoutAccess,
    });

    expect(screen.getByTestId('api-keys-blocked')).toBeTruthy();
    expect(listKeys).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Criar chave' })).toBeNull();
  });
});
