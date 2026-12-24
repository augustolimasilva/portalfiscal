import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/notifications', () => ({
  notificationsApi: {
    preview: vi.fn(),
    confirmSend: vi.fn(),
  },
}));

import { notificationsApi } from '@/lib/api/notifications';

import { AlertConfirmModal } from './alert-confirm-modal';

function renderModal(locked = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  render(
    <AlertConfirmModal
      open
      onClose={onClose}
      tenantId="t1"
      locked={locked}
      defaults={{
        clientId: '11111111-1111-1111-1111-111111111111',
        templateName: 'alerta_divergencia_ibs_cbs_v1',
        variables: { competencia: '2026-12', riscoBrl: '100.00' },
      }}
    />,
    { wrapper },
  );
  return { onClose };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AlertConfirmModal (#42)', () => {
  it('exige prévia e confirm-send; cancelar não envia', async () => {
    vi.mocked(notificationsApi.preview).mockResolvedValue({
      id: 'n1',
      channel: 'WHATSAPP',
      templateName: 'alerta_divergencia_ibs_cbs_v1',
      recipient: '5511999999999',
      bodyPreview: 'Prévia do alerta fiscal',
      status: 'PENDING_CONFIRMATION',
      meta: { disclaimer: 'CRC' },
    });
    vi.mocked(notificationsApi.confirmSend).mockResolvedValue({
      id: 'n1',
      status: 'QUEUED',
      confirmedBy: 'u1',
      confirmedAt: '2026-12-24T10:00:00.000Z',
      jobId: 'job-1',
    });

    const { onClose } = renderModal();

    expect(screen.getByTestId('alert-confirm-send')).toBeDisabled();

    fireEvent.change(screen.getByTestId('alert-recipient'), {
      target: { value: '5511999999999' },
    });
    fireEvent.click(screen.getByTestId('alert-generate-preview'));

    await waitFor(() => {
      expect(screen.getByTestId('alert-body-preview')).toHaveTextContent(
        'Prévia do alerta fiscal',
      );
    });
    expect(notificationsApi.preview).toHaveBeenCalled();
    expect(notificationsApi.confirmSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('alert-cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(notificationsApi.confirmSend).not.toHaveBeenCalled();
  });

  it('confirma envio apenas via confirm-send', async () => {
    vi.mocked(notificationsApi.preview).mockResolvedValue({
      id: 'n2',
      channel: 'EMAIL',
      templateName: 'alerta_divergencia_ibs_cbs_v1',
      recipient: 'a@b.com',
      bodyPreview: 'Corpo',
      status: 'PENDING_CONFIRMATION',
      meta: { disclaimer: 'CRC' },
    });
    vi.mocked(notificationsApi.confirmSend).mockResolvedValue({
      id: 'n2',
      status: 'QUEUED',
      confirmedBy: 'u1',
      confirmedAt: '2026-12-24T10:00:00.000Z',
      jobId: 'job-2',
    });

    renderModal();
    fireEvent.change(screen.getByTestId('alert-channel'), {
      target: { value: 'EMAIL' },
    });
    fireEvent.change(screen.getByTestId('alert-recipient'), {
      target: { value: 'a@b.com' },
    });
    fireEvent.click(screen.getByTestId('alert-generate-preview'));
    await waitFor(() => {
      expect(screen.getByTestId('alert-confirm-send')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('alert-confirm-send'));
    await waitFor(() => {
      expect(notificationsApi.confirmSend).toHaveBeenCalledWith('n2');
    });
  });
});
