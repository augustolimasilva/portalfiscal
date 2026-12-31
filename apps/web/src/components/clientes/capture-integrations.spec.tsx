import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CaptureIntegrations } from './capture-integrations';

const createIntegration = vi.fn();
const listIntegrations = vi.fn();
const listCaptureJobs = vi.fn();

vi.mock('@/lib/api/integrations', () => ({
  integrationsApi: {
    create: (...args: unknown[]) => createIntegration(...args),
    list: (...args: unknown[]) => listIntegrations(...args),
    listCaptureJobs: (...args: unknown[]) => listCaptureJobs(...args),
    sync: vi.fn(),
  },
}));

function renderCapture() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CaptureIntegrations
        tenantId="11111111-1111-1111-1111-111111111111"
        clientId="22222222-2222-2222-2222-222222222222"
        locked={false}
      />
    </QueryClientProvider>,
  );
}

describe('CaptureIntegrations', () => {
  beforeEach(() => {
    createIntegration.mockReset();
    listIntegrations.mockReset();
    listCaptureJobs.mockReset();
    listIntegrations.mockResolvedValue({ data: [] });
    listCaptureJobs.mockResolvedValue({ data: [], meta: { page: 1, pageSize: 10, total: 0 } });
    createIntegration.mockResolvedValue({
      id: 'cred-1',
      provider: 'SIEG',
      label: 'SIEG',
      active: true,
      lastNsu: null,
      lastSyncedAt: null,
      lastError: null,
    });
  });

  it('SIEG exige jwt e envia jwt + apiKey no payload', async () => {
    renderCapture();

    await waitFor(() => {
      expect(screen.getByTestId('capture-create-form')).toBeTruthy();
    });

    expect(screen.getByText('Token de acesso SIEG')).toBeTruthy();
    expect(screen.getByText(/copie o token de acesso à API/i)).toBeTruthy();
    expect(screen.getByTestId('capture-cred-jwt')).toBeTruthy();

    fireEvent.change(screen.getByTestId('capture-cred-apiKey'), {
      target: { value: 'sieg-api-key' },
    });
    fireEvent.click(screen.getByTestId('capture-save'));

    await waitFor(() => {
      expect(createIntegration).not.toHaveBeenCalled();
    });
    expect(await screen.findByText(/Preencha Token de acesso SIEG/i)).toBeTruthy();

    fireEvent.change(screen.getByTestId('capture-cred-jwt'), {
      target: { value: 'sieg-jwt-token' },
    });
    fireEvent.click(screen.getByTestId('capture-save'));

    await waitFor(() => {
      expect(createIntegration).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'SIEG',
          credentials: {
            jwt: 'sieg-jwt-token',
            apiKey: 'sieg-api-key',
          },
        }),
      );
    });
  });
});
