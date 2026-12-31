import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    list: vi.fn(),
  },
}));

vi.mock('@/lib/api/reports', () => ({
  reportsApi: {
    list: vi.fn(),
    preview: vi.fn(),
    download: vi.fn(),
    generate: vi.fn(),
  },
}));

import { clientsApi } from '@/lib/api/clients';
import { reportsApi } from '@/lib/api/reports';

import { RelatoriosView } from './relatorios-view';

const clientId = '11111111-1111-4111-8111-111111111111';
const reportId = '22222222-2222-4222-8222-222222222222';

function me(
  overrides?: Partial<AuthMeResponse> & {
    impersonation?: AuthMeResponse['impersonation'];
  },
): AuthMeResponse {
  return {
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
      planCode: 'STARTER',
    },
    quotas: {
      clientsUsed: 1,
      clientsMax: 10,
      xmlsMonthUsed: 0,
      xmlsMonthMax: 1000,
      aiCreditsUsed: 0,
      aiCreditsMax: 100,
    },
    ...overrides,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('RelatoriosView impersonação (PR #93 QA)', () => {
  beforeEach(() => {
    beforeEachMocks();
  });

  it('oculta Gerar/WhatsApp/E-mail em DIAGNOSTIC_RETRY', async () => {
    render(
      <RelatoriosView
        me={me({
          impersonation: {
            id: 'imp-1',
            platformUserName: 'Support',
            mode: 'DIAGNOSTIC_RETRY',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            reason: 'ticket-qa-93',
          },
        })}
      />,
      { wrapper },
    );

    await waitFor(() => {
      expect(screen.getByTestId('relatorios-history')).toBeTruthy();
    });

    expect(screen.queryByTestId('relatorios-generate')).toBeNull();
    expect(screen.getByTestId('relatorios-generate-locked')).toBeTruthy();
    expect(screen.queryByTestId(`report-whatsapp-${reportId}`)).toBeNull();
    expect(screen.queryByTestId(`report-email-${reportId}`)).toBeNull();
    expect(screen.getByTestId(`report-download-${reportId}`)).toBeTruthy();
  });

  it('oculta Gerar/WhatsApp/E-mail em READ_ONLY', async () => {
    render(
      <RelatoriosView
        me={me({
          impersonation: {
            id: 'imp-2',
            platformUserName: 'Support',
            mode: 'READ_ONLY',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            reason: 'ticket-qa-93',
          },
        })}
      />,
      { wrapper },
    );

    await waitFor(() => {
      expect(screen.getByTestId('relatorios-generate-locked')).toBeTruthy();
    });
    expect(screen.queryByTestId('relatorios-generate')).toBeNull();
    expect(screen.queryByTestId(`report-whatsapp-${reportId}`)).toBeNull();
  });
});

describe('RelatoriosView rótulos (QA E2E #98)', () => {
  beforeEach(() => {
    beforeEachMocks();
  });

  it('mostra gerado por nome (nunca UUID) e Preço base/final na prévia', async () => {
    render(<RelatoriosView me={me()} />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText(/gerado por Carlos Lima/i)).toBeTruthy();
    });
    expect(screen.queryByText(/gerado por u1/i)).toBeNull();
    expect(screen.queryByText(/gerado por [0-9a-f]{8}/i)).toBeNull();

    await waitFor(() => {
      expect(screen.getByText('Preço base')).toBeTruthy();
      expect(screen.getByText('Preço final')).toBeTruthy();
    });
    expect(screen.queryByText('P_base')).toBeNull();
    expect(screen.queryByText('P_final')).toBeNull();
    expect(screen.getByText(/Vigente desde 01\/01\/2026/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gerar relatório' })).toBeTruthy();
    expect(screen.getByText('Código do relatório de origem')).toBeTruthy();
    expect(
      screen.getByText(/após o batimento, use o campo “Código do relatório de origem”/i),
    ).toBeTruthy();
    expect(screen.queryByText(/sourceKind/i)).toBeNull();
    expect(screen.queryByText(/fiscalRuleVersionId\s*:/i)).toBeNull();
  });

  it('mostra falha de TenantAccess amigável (não Processando nem código cru)', async () => {
    beforeEachMocks();
    vi.mocked(reportsApi.list).mockResolvedValue({
      data: [
        {
          id: reportId,
          clientId,
          competence: '2026-12',
          type: 'APURACAO_ASSISTIDA_PDF',
          title: 'Relatório bloqueado',
          version: 1,
          deliveryStatus: 'QUEUED',
          generationError: 'TENANT_PAST_DUE',
          fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
          fiscalRuleLabel: 'Regras vigentes',
          generatedBy: { name: 'Carlos Lima', email: 'c@ex.com' },
          createdAt: new Date().toISOString(),
        },
      ],
      meta: {
        page: 1,
        pageSize: 30,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
        disclaimer: 'CRC',
      },
    } as never);

    render(<RelatoriosView me={me()} />, { wrapper });

    await waitFor(() => {
      expect(
        screen.getByTestId(`report-delivery-label-${reportId}`),
      ).toHaveTextContent('Não gerado: assinatura em atraso');
    });
    expect(screen.queryByText(/Processando/i)).toBeNull();
    expect(screen.queryByText(/TENANT_PAST_DUE/)).toBeNull();
    expect(
      screen.getByTestId(`report-download-${reportId}`),
    ).toBeDisabled();
  });

  it('exibe Usuário removido quando o autor não tem nome/e-mail', async () => {
    beforeEachMocks();
    vi.mocked(reportsApi.list).mockResolvedValue({
      data: [
        {
          id: reportId,
          clientId,
          competence: '2026-12',
          type: 'APURACAO_ASSISTIDA_PDF',
          title: 'Relatório QA',
          version: 1,
          deliveryStatus: 'GENERATED',
          fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
          fiscalRuleLabel: 'Regras vigentes (atualização automática)',
          generatedBy: { name: 'Usuário removido', email: null },
          createdAt: new Date().toISOString(),
        },
      ],
      meta: {
        page: 1,
        pageSize: 30,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
        disclaimer: 'CRC',
      },
    } as never);

    render(<RelatoriosView me={me()} />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText(/gerado por Usuário removido/i)).toBeTruthy();
    });
  });
});

function beforeEachMocks() {
  vi.mocked(clientsApi.list).mockResolvedValue({
    data: [
      {
        id: clientId,
        cnpj: '12345678000195',
        razaoSocial: 'Cliente QA',
        taxRegime: 'LUCRO_PRESUMIDO',
        contactEmail: null,
        contactWhatsapp: null,
        createdAt: new Date().toISOString(),
      },
    ],
    meta: {
      page: 1,
      pageSize: 100,
      total: 1,
      totalPages: 1,
      fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
      disclaimer: 'CRC',
    },
  } as never);

  vi.mocked(reportsApi.list).mockResolvedValue({
    data: [
      {
        id: reportId,
        clientId,
        competence: '2026-12',
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Relatório QA',
        version: 1,
        deliveryStatus: 'GENERATED',
        fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
        fiscalRuleLabel: 'Vigente desde 01/01/2026 · regime 1.0.0',
        generatedBy: { name: 'Carlos Lima', email: 'carlos@ex.com' },
        createdAt: new Date().toISOString(),
      },
    ],
    meta: {
      page: 1,
      pageSize: 30,
      total: 1,
      totalPages: 1,
      fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
      disclaimer: 'CRC',
    },
  } as never);

  vi.mocked(reportsApi.preview).mockResolvedValue({
    id: reportId,
    title: 'Relatório QA',
    type: 'APURACAO_ASSISTIDA_PDF',
    competence: '2026-12',
    version: 1,
    deliveryStatus: 'GENERATED',
    whiteLabel: {
      tenantName: 'Escritório',
      logoUrl: null,
      primaryColorHex: '#10B981',
    },
    kpis: [
      { label: 'P_base', value: '100.00' },
      { label: 'P_final', value: '110.00' },
    ],
    bodyLines: [
      'sourceKind: debitos',
      'fiscalRuleVersionId: 33333333-3333-4333-8333-333333333333',
      '1. P_base=100.00 CBS=9.00 IBS=1.00 P_final=110.00',
    ],
    notices: [],
    aiSummaryText: null,
    fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
    fiscalRuleLabel: 'Vigente desde 01/01/2026 · regime 1.0.0',
    generatedBy: { name: 'Carlos Lima', email: 'carlos@ex.com' },
    meta: {
      fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
      disclaimer: 'CRC',
    },
  } as never);
}
