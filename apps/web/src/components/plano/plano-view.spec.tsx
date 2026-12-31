import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const getBilling = vi.fn();
const checkout = vi.fn();

vi.mock('@/lib/api/billing', () => ({
  billingApi: {
    get: (...args: unknown[]) => getBilling(...args),
    checkout: (...args: unknown[]) => checkout(...args),
  },
}));

import type { AuthMeResponse } from '@/lib/api/types';

import { PlanoView } from './plano-view';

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
    cnpj: '12345678000199',
    status: 'ACTIVE',
    openQueueEnabled: false,
    planCode: 'starter',
    accessLevel: 'FULL',
  },
  quotas: {
    clientsUsed: 2,
    clientsMax: 10,
    xmlsMonthUsed: 8,
    xmlsMonthMax: 10,
    aiCreditsUsed: 10,
    aiCreditsMax: 10,
  },
};

function renderPlano(session: AuthMeResponse = me) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PlanoView me={session} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PlanoView', () => {
  it('mostra plano, cotas com destaque e NFS-e', async () => {
    getBilling.mockResolvedValue({
      plan: {
        code: 'starter',
        name: 'Starter',
        priceCents: 9900,
        maxClients: 10,
        maxXmlsMonth: 10,
        maxAiCredits: 10,
      },
      effectiveLimits: {
        maxClients: 10,
        maxXmlsMonth: 10,
        maxAiCredits: 10,
        overridden: false,
      },
      tenantStatus: 'ACTIVE',
      trialEndsAt: null,
      subscription: {
        status: 'ACTIVE',
        currentPeriodEnd: '2027-01-31T00:00:00.000Z',
      },
      quotas: {
        clientsUsed: 2,
        clientsMax: 10,
        xmlsMonthUsed: 8,
        xmlsMonthMax: 10,
        aiCreditsUsed: 10,
        aiCreditsMax: 10,
        window: {
          startUtc: '2026-12-01T03:00:00.000Z',
          endUtc: '2027-01-01T03:00:00.000Z',
        },
      },
      invoices: [
        {
          id: 'inv1',
          status: 'RECEIVED',
          valueCents: 9900,
          dueDate: '2026-12-10',
          invoiceUrl: 'https://asaas.test/pay/1',
          nfseUrl: 'https://asaas.test/nfse/1',
        },
        {
          id: 'inv2',
          status: 'PENDING',
          valueCents: 9900,
          dueDate: '2027-01-10',
          invoiceUrl: null,
          nfseUrl: null,
        },
      ],
      availablePlans: [
        {
          code: 'starter',
          name: 'Starter',
          priceCents: 9900,
          maxClients: 10,
          maxXmlsMonth: 10,
          maxAiCredits: 10,
        },
        {
          code: 'pro',
          name: 'Pro',
          priceCents: 19900,
          maxClients: 50,
          maxXmlsMonth: 5000,
          maxAiCredits: 2000,
        },
      ],
    });

    renderPlano();

    await waitFor(() => {
      expect(screen.getAllByText('Starter').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('quota-xmls').getAttribute('data-quota-level')).toBe(
      'warn',
    );
    expect(
      screen.getByTestId('quota-aiCredits').getAttribute('data-quota-level'),
    ).toBe('full');
    expect(screen.getAllByText('Nota fiscal (NFS-e)').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('Nota fiscal ainda não disponível').length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Pro')).toBeTruthy();
  });

  it('bloqueia impersonação sem chamar a API', () => {
    renderPlano({
      ...me,
      impersonation: {
        id: 'i1',
        platformUserName: 'Suporte',
        mode: 'READ_ONLY',
        expiresAt: '2099-01-01T00:00:00.000Z',
        reason: 'ticket-12345',
      },
    });
    expect(screen.getByTestId('plano-impersonation-blocked')).toBeTruthy();
    expect(getBilling).not.toHaveBeenCalled();
  });

  it('mostra aviso PAST_DUE', async () => {
    getBilling.mockResolvedValue({
      plan: {
        code: 'starter',
        name: 'Starter',
        priceCents: 9900,
        maxClients: 10,
        maxXmlsMonth: 100,
        maxAiCredits: 50,
      },
      effectiveLimits: {
        maxClients: 10,
        maxXmlsMonth: 100,
        maxAiCredits: 50,
        overridden: false,
      },
      tenantStatus: 'PAST_DUE',
      trialEndsAt: null,
      subscription: { status: 'OVERDUE', currentPeriodEnd: null },
      quotas: {
        clientsUsed: 1,
        clientsMax: 10,
        xmlsMonthUsed: 1,
        xmlsMonthMax: 100,
        aiCreditsUsed: 1,
        aiCreditsMax: 50,
        window: {
          startUtc: '2026-12-01T03:00:00.000Z',
          endUtc: '2027-01-01T03:00:00.000Z',
        },
      },
      invoices: [],
      availablePlans: [],
    });

    renderPlano({
      ...me,
      tenant: { ...me.tenant, status: 'PAST_DUE', accessLevel: 'READ_ONLY' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('tenant-access-banner')).toBeTruthy();
    });
    expect(
      screen.getByTestId('tenant-access-banner').getAttribute('data-banner-kind'),
    ).toBe('PAST_DUE');
    expect(screen.getByText('Nenhuma fatura emitida até agora.')).toBeTruthy();
  });

  it('exibe mensagem amigável em CHECKOUT_IN_PROGRESS', async () => {
    getBilling.mockResolvedValue({
      plan: {
        code: 'starter',
        name: 'Starter',
        priceCents: 9900,
        maxClients: 10,
        maxXmlsMonth: 100,
        maxAiCredits: 50,
      },
      effectiveLimits: {
        maxClients: 10,
        maxXmlsMonth: 100,
        maxAiCredits: 50,
        overridden: false,
      },
      tenantStatus: 'TRIAL',
      trialEndsAt: '2099-01-01T00:00:00.000Z',
      subscription: null,
      quotas: {
        clientsUsed: 0,
        clientsMax: 10,
        xmlsMonthUsed: 0,
        xmlsMonthMax: 100,
        aiCreditsUsed: 0,
        aiCreditsMax: 50,
        window: {
          startUtc: '2026-12-01T03:00:00.000Z',
          endUtc: '2027-01-01T03:00:00.000Z',
        },
      },
      invoices: [],
      availablePlans: [
        {
          code: 'starter',
          name: 'Starter',
          priceCents: 9900,
          maxClients: 10,
          maxXmlsMonth: 100,
          maxAiCredits: 50,
        },
      ],
    });
    checkout.mockRejectedValue({
      code: 'CHECKOUT_IN_PROGRESS',
      message: 'Já existe um checkout em andamento para este escritório; tente novamente em instantes',
      correlationId: 'corr-checkout',
      status: 409,
    });

    renderPlano({
      ...me,
      tenant: { ...me.tenant, status: 'TRIAL', accessLevel: 'FULL' },
    });

    await waitFor(() => {
      expect(screen.getByText('Ir para pagamento')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('Ir para pagamento'));

    await waitFor(() => {
      expect(
        screen.getByText(
          'Já existe um checkout em andamento. Aguarde alguns segundos e tente novamente.',
        ),
      ).toBeTruthy();
    });
    expect(screen.queryByText(/CHECKOUT_IN_PROGRESS/)).toBeNull();
    expect(screen.getByText('Código de suporte')).toBeTruthy();
  });
});
