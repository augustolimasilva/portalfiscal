import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppShell } from './app-shell';

const replace = vi.fn();
const refresh = vi.fn();
const logoutApi = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/app/gestao',
  useRouter: () => ({ replace, refresh }),
}));

vi.mock('@/lib/api/auth', () => ({
  tenantAuthApi: {
    logout: (...args: unknown[]) => logoutApi(...args),
  },
}));

const me = {
  user: {
    id: 'u1',
    name: 'Carlos Lima',
    email: 'dono@example.com',
    role: 'TENANT_OWNER' as const,
    totpEnabled: false,
  },
  tenant: {
    id: 't1',
    name: 'Escritório Alfa',
    cnpj: '12345678000199',
    status: 'ACTIVE',
    openQueueEnabled: false,
    planCode: 'starter',
    accessLevel: 'FULL' as const,
  },
  quotas: {
    clientsUsed: 1,
    clientsMax: 10,
    xmlsMonthUsed: 0,
    xmlsMonthMax: 100,
    aiCreditsUsed: 0,
    aiCreditsMax: 50,
  },
};

describe('AppShell logout', () => {
  beforeEach(() => {
    replace.mockReset();
    refresh.mockReset();
    logoutApi.mockReset();
    logoutApi.mockResolvedValue(undefined);
  });

  it('limpa o cache do React Query ao sair', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(['sentinel-tenant-cache'], { keep: true });
    const clearSpy = vi.spyOn(client, 'clear');

    render(
      <QueryClientProvider client={client}>
        <AppShell me={me}>
          <p>conteúdo</p>
        </AppShell>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));

    await waitFor(() => {
      expect(logoutApi).toHaveBeenCalled();
      expect(clearSpy).toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith('/login');
    });
    expect(client.getQueryData(['sentinel-tenant-cache'])).toBeUndefined();
  });
});
