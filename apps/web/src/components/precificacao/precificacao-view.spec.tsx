import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';
import type { PricingSimulateResponse } from '@/lib/api/types-fiscal';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    list: vi.fn(),
  },
}));

vi.mock('@/lib/api/pricing', () => ({
  pricingApi: {
    simulate: vi.fn(),
    exportAndDownload: vi.fn(),
  },
}));

vi.mock('@/lib/api/ai', () => ({
  aiApi: {
    explainPricing: vi.fn(),
  },
}));

import { aiApi } from '@/lib/api/ai';
import { clientsApi } from '@/lib/api/clients';
import { pricingApi } from '@/lib/api/pricing';

import { PrecificacaoView } from './precificacao-view';

const clientId = '11111111-1111-1111-1111-111111111111';
const simulationId = '44444444-4444-4444-4444-444444444444';

function me(): AuthMeResponse {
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
      aiCreditsUsed: 2,
      aiCreditsMax: 100,
    },
  };
}

const simulateResponse: PricingSimulateResponse = {
  id: simulationId,
  clientId,
  competence: '2026-12',
  title: 'Precificação 2027',
  scenario: 'PRESERVE_MARGIN',
  createdAt: '2026-12-20T12:00:00.000Z',
  items: [
    {
      codigoProduto: 'SKU-DEMO',
      descricao: 'Simulação Lucro Real',
      ncm: '',
      cClassTrib: '',
      pAtual: '100',
      rlAtual: '72.75',
      cLiqAtual: '36.38',
      mAlvo: '20.00',
      cf: '16.38',
      rlNec: '72.75',
      pBase2027: '88.72',
      baseIva: '72.75',
      cbs2027: '7.57',
      ibs2027: '0.07',
      pFinal2027: '96.36',
      variacaoPrecoPct: '-3.64',
      margemPreservada: '20.00',
      tributosAtuaisPorDentroPct: '27.25',
      keepPrice: {
        pFinal2027: '100.00',
        pBase2027: '92.07',
        cbs2027: '7.85',
        ibs2027: '0.08',
        margemResultante: '22.75',
      },
      tCbs2027: '0.104',
      tIbs2027: '0.001',
      tIcms2027: '0',
    },
  ],
  meta: {
    fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
    rtcRegularVersion: '1.0.0',
    disclaimer: 'disclaimer-test',
  },
};

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<PrecificacaoView me={me()} />, { wrapper });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PrecificacaoView (#32)', () => {
  it('usa default oficial 10,4%/0,1%, preset 60% e tabela Atual vs 2027', async () => {
    vi.mocked(clientsApi.list).mockResolvedValue({
      data: [
        {
          id: clientId,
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
        },
      ],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    vi.mocked(pricingApi.simulate).mockResolvedValue(simulateResponse);

    renderView();

    // UI permanece em percentual (0,1% / 0,04%), não em fração.
    expect(screen.getByTestId('input-t-cbs')).toHaveValue('10.4');
    expect(screen.getByTestId('input-t-ibs')).toHaveValue('0.1');

    fireEvent.click(screen.getByTestId('rate-preset-reduction-60'));
    expect(screen.getByTestId('input-t-cbs')).toHaveValue('4.16');
    expect(screen.getByTestId('input-t-ibs')).toHaveValue('0.04');

    fireEvent.click(screen.getByTestId('rate-preset-standard'));
    expect(screen.getByTestId('input-t-cbs')).toHaveValue('10.4');
    expect(screen.getByTestId('input-t-ibs')).toHaveValue('0.1');

    await waitFor(() => {
      expect(screen.getByTestId('pricing-simulate')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('pricing-simulate'));

    await waitFor(() => {
      expect(screen.getByTestId('pricing-result')).toBeInTheDocument();
    });

    expect(pricingApi.simulate).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            tCbs2027: '0.104',
            tIbs2027: '0.001',
            tPc: '0.0925',
          }),
        ],
      }),
    );
    expect(screen.getByTestId('result-p-final')).toHaveTextContent('R$');
    expect(screen.getByTestId('result-keep-price-margin')).toBeInTheDocument();
    expect(screen.getByTestId('pricing-export-pdf')).not.toBeDisabled();
    expect(screen.getByTestId('pricing-export-pdf')).toHaveTextContent(
      /Exportar PDF Consultivo/i,
    );
    expect(screen.getByTestId('pricing-export-csv')).toHaveTextContent(
      'Exportar CSV',
    );
    expect(screen.getByTestId('pricing-export-xlsx')).toHaveTextContent(
      'Exportar XLSX',
    );
    expect(screen.queryByTestId('crc-disclaimer')).not.toBeInTheDocument();
    expect(screen.queryByText(/sidecars/i)).not.toBeInTheDocument();
  });

  it('envia Lucro Real 8,8%/0,1% como 0.088/0.001 e exibe P_final 95,19', async () => {
    vi.mocked(clientsApi.list).mockResolvedValue({
      data: [
        {
          id: clientId,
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
        },
      ],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    vi.mocked(pricingApi.simulate).mockResolvedValue({
      ...simulateResponse,
      items: [
        {
          ...simulateResponse.items[0]!,
          cbs2027: '6.40',
          ibs2027: '0.07',
          pFinal2027: '95.19',
          variacaoPrecoPct: '-4.81',
          tCbs2027: '0.088',
          tIbs2027: '0.001',
        },
      ],
    });

    renderView();

    fireEvent.click(screen.getByTestId('rate-preset-custom'));
    fireEvent.change(screen.getByTestId('input-t-cbs'), {
      target: { value: '8.8' },
    });
    expect(screen.getByTestId('input-t-ibs')).toHaveValue('0.1');

    await waitFor(() => {
      expect(screen.getByTestId('pricing-simulate')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('pricing-simulate'));

    await waitFor(() => {
      expect(pricingApi.simulate).toHaveBeenCalled();
    });
    expect(pricingApi.simulate).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            tCbs2027: '0.088',
            tIbs2027: '0.001',
          }),
        ],
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId('result-p-final')).toHaveTextContent('95,19');
    });
    expect(screen.getByTestId('result-ibs')).toHaveTextContent('0,07');
  });

  it('explica com IA e exporta CSV/XLSX', async () => {
    vi.mocked(clientsApi.list).mockResolvedValue({
      data: [
        {
          id: clientId,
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
        },
      ],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    vi.mocked(pricingApi.simulate).mockResolvedValue(simulateResponse);
    vi.mocked(aiApi.explainPricing).mockResolvedValue({
      simulationId,
      persisted: true,
      explanation: {
        categorySummaryPtBr: 'O novo preço preserva a margem alvo.',
        bulletPoints: ['CBS por fora', 'IBS residual'],
      },
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer-test',
      },
    });
    vi.mocked(pricingApi.exportAndDownload).mockResolvedValue({
      filename: `precificacao-2027-${simulationId}.csv`,
    });

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId('pricing-simulate')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('pricing-simulate'));

    await waitFor(() => {
      expect(screen.getByTestId('pricing-explain-ai')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('pricing-explain-ai'));
    await waitFor(() => {
      expect(screen.getByTestId('pricing-ai-explanation')).toHaveTextContent(
        'O novo preço preserva a margem alvo.',
      );
    });

    fireEvent.click(screen.getByTestId('pricing-export-csv'));
    await waitFor(() => {
      expect(pricingApi.exportAndDownload).toHaveBeenCalledWith(
        simulationId,
        'csv',
      );
    });

    fireEvent.click(screen.getByTestId('pricing-export-xlsx'));
    await waitFor(() => {
      expect(pricingApi.exportAndDownload).toHaveBeenCalledWith(
        simulationId,
        'xlsx',
      );
    });
  });

  it('limpa o resultado ao trocar o estabelecimento', async () => {
    const otherClientId = '66666666-6666-6666-6666-666666666666';
    vi.mocked(clientsApi.list).mockResolvedValue({
      data: [
        {
          id: clientId,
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
        },
        {
          id: otherClientId,
          tenantId: 't1',
          cnpj: '98765432000111',
          razaoSocial: 'Cliente B',
          nomeFantasia: null,
          establishmentType: 'FILIAL',
          taxRegime: 'LUCRO_PRESUMIDO',
          cnaePrincipal: null,
          uf: 'RJ',
          contactName: null,
          contactEmail: null,
          contactWhatsapp: null,
          whatsappOptInAt: null,
          active: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
    });
    vi.mocked(pricingApi.simulate).mockResolvedValue(simulateResponse);

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId('pricing-simulate')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('pricing-simulate'));
    await waitFor(() => {
      expect(screen.getByTestId('pricing-result')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('pricing-client-select'), {
      target: { value: otherClientId },
    });

    await waitFor(() => {
      expect(screen.queryByTestId('pricing-result')).not.toBeInTheDocument();
    });
  });
});
