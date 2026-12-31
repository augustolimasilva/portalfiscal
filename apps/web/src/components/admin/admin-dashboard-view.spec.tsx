import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminDashboardView } from './admin-dashboard-view';

const dashboard = vi.fn();

vi.mock('@/lib/api/admin', () => ({
  adminApi: {
    dashboard: (...args: unknown[]) => dashboard(...args),
  },
}));

function renderDashboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdminDashboardView />
    </QueryClientProvider>,
  );
}

describe('AdminDashboardView', () => {
  beforeEach(() => {
    dashboard.mockReset();
    dashboard.mockResolvedValue({
      mrrCents: 9900,
      tenants: { active: 2, trial: 1, delinquent: 0 },
      usage: { xmlsMonth: 10, aiCreditsMonth: 3 },
      queues: [],
    });
  });

  it('abre tooltip de MRR por teclado/toque e rotula períodos de teste', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('admin-dashboard')).toBeTruthy();
    });

    expect(screen.getByText('Períodos de teste')).toBeTruthy();
    expect(screen.queryByTestId('mrr-tooltip')).toBeNull();

    fireEvent.click(screen.getByTestId('mrr-tooltip-trigger'));
    expect(screen.getByTestId('mrr-tooltip')).toBeTruthy();
    expect(
      screen.getByText(/Escritório suspenso com assinatura ativa entra no MRR/),
    ).toBeTruthy();
  });
});
