import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    list: vi.fn(),
  },
}));

vi.mock('@/lib/api/simples', () => ({
  simplesApi: {
    compare: vi.fn(),
    downloadPdf: vi.fn(),
  },
}));

import { clientsApi } from '@/lib/api/clients';
import { simplesApi } from '@/lib/api/simples';

import { SimplesView } from './simples-view';

const clientId = '11111111-1111-1111-1111-111111111111';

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
      aiCreditsUsed: 0,
      aiCreditsMax: 100,
    },
  };
}

function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<SimplesView me={me()} />, { wrapper });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SimplesView (#32)', () => {
  it('exibe premissas editáveis, nota do contador e comparativo com versões/CRC', async () => {
    vi.mocked(clientsApi.list).mockResolvedValue({
      data: [
        {
          id: clientId,
          tenantId: 't1',
          cnpj: '12345678000199',
          razaoSocial: 'Cliente Demo',
          nomeFantasia: null,
          establishmentType: 'MATRIZ',
          taxRegime: 'SIMPLES_NACIONAL',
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
    vi.mocked(simplesApi.compare).mockResolvedValue({
      id: '55555555-5555-5555-5555-555555555555',
      clientId,
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '100000.00',
        comprasComCreditoBrl: '40000.00',
        outrosCustosBrl: '10000.00',
        aliquotaEfetivaDas: '7.30',
        pCbsSn: '2.20',
        pIbsSn: '0.03',
        percentualClientesB2b: '100',
        tCbsRegular: '0.104',
        tIbsRegular: '0.001',
      },
      simples: {
        resultadoBrl: '82700.00',
        dasBrl: '7300.00',
        cbsSnBrl: '2200.00',
        ibsSnBrl: '30.00',
        creditoB2bBrl: '2230.00',
        custoB2bBrl: '5070.00',
      },
      regular: {
        resultadoBrl: '85000.00',
        deltaResultadoBrl: '2300.00',
        dasResidualBrl: '5070.00',
        cbsDebitoBrl: '9400.00',
        ibsDebitoBrl: '90.00',
        cbsCreditoBrl: '3760.00',
        ibsCreditoBrl: '36.00',
        creditoB2bBrl: '3796.00',
        custoB2bBrl: '5694.00',
        deltaCustoB2bBrl: '624.00',
      },
      versions: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        simplesEngineVersion: 'rtc-simples-1.2.0',
        regularEngineVersion: 'rtc-regular-1.2.0',
      },
      createdAt: '2026-12-20T12:00:00.000Z',
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.2.0',
        rtcSimplesVersion: '1.2.0',
        disclaimer: CRC_DISCLAIMER,
        simplesEngineVersion: 'rtc-simples-1.2.0',
        regularEngineVersion: 'rtc-regular-1.2.0',
        engineMode: 'http',
      },
    });

    renderView();

    expect(screen.getByTestId('simples-premises-note')).toHaveTextContent(
      /premissas informadas pelo contador/i,
    );
    // UI permanece em percentual (0,1%); a fração 0.001 vai só no payload.
    expect(screen.getByTestId('input-tcbs-regular')).toHaveValue('10.4');
    expect(screen.getByTestId('input-tibs-regular')).toHaveValue('0.1');
    expect(screen.getByTestId('simples-export-pdf')).toBeDisabled();

    await waitFor(() => {
      expect(screen.getByTestId('simples-compare')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('simples-compare'));

    await waitFor(() => {
      expect(simplesApi.compare).toHaveBeenCalled();
    });
    expect(simplesApi.compare).toHaveBeenCalledWith(
      expect.objectContaining({
        premises: expect.objectContaining({
          tCbsRegular: '0.104',
          tIbsRegular: '0.001',
          pIbsSn: '0.03',
          aliquotaEfetivaDas: '7.30',
        }),
      }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('simples-result')).toBeInTheDocument();
    });

    expect(screen.getByTestId('card-simples')).toBeInTheDocument();
    expect(screen.getByTestId('card-regular')).toBeInTheDocument();
    expect(screen.getByTestId('simples-resultado')).toBeInTheDocument();
    expect(screen.getByTestId('regular-credito-b2b')).toBeInTheDocument();
    expect(screen.getByTestId('regular-custo-b2b')).toBeInTheDocument();
    expect(screen.getByTestId('simples-engine-version')).toHaveTextContent(
      'rtc-simples-1.2.0',
    );
    expect(screen.getByTestId('regular-engine-version')).toHaveTextContent(
      'rtc-regular-1.2.0',
    );
    expect(screen.getByTestId('simples-fiscal-rule-version')).toHaveTextContent(
      'rtc-regular-1.2.0',
    );
    expect(screen.getByTestId('simples-fiscal-rule-version')).not.toHaveTextContent(
      /^Regime /,
    );
    expect(screen.getByTestId('simples-fiscal-rule-id')).toHaveTextContent(
      '33333333-3333-3333-3333-333333333333',
    );
    expect(screen.queryByText('fiscalRuleVersionId')).not.toBeInTheDocument();
    expect(screen.queryByText('simplesEngineVersion')).not.toBeInTheDocument();
    expect(screen.queryByTestId('crc-disclaimer')).not.toBeInTheDocument();
    expect(screen.getByTestId('simples-export-pdf')).not.toBeDisabled();
  });

  it('limpa o comparativo ao trocar o estabelecimento', async () => {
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
          taxRegime: 'SIMPLES_NACIONAL',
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
          taxRegime: 'SIMPLES_NACIONAL',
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
    vi.mocked(simplesApi.compare).mockResolvedValue({
      id: '55555555-5555-5555-5555-555555555555',
      clientId,
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '100000.00',
        comprasComCreditoBrl: '40000.00',
        outrosCustosBrl: '10000.00',
        aliquotaEfetivaDas: '7.30',
        pCbsSn: '2.20',
        pIbsSn: '0.03',
        percentualClientesB2b: '100',
        tCbsRegular: '0.104',
        tIbsRegular: '0.001',
      },
      simples: {
        resultadoBrl: '82700.00',
        dasBrl: '7300.00',
        cbsSnBrl: '2200.00',
        ibsSnBrl: '30.00',
        creditoB2bBrl: '2230.00',
        custoB2bBrl: '5070.00',
      },
      regular: {
        resultadoBrl: '85000.00',
        deltaResultadoBrl: '2300.00',
        dasResidualBrl: '5070.00',
        cbsDebitoBrl: '9400.00',
        ibsDebitoBrl: '90.00',
        cbsCreditoBrl: '3760.00',
        ibsCreditoBrl: '36.00',
        creditoB2bBrl: '3796.00',
        custoB2bBrl: '5694.00',
        deltaCustoB2bBrl: '624.00',
      },
      versions: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        simplesEngineVersion: 'rtc-simples-1.2.0',
        regularEngineVersion: 'rtc-regular-1.2.0',
      },
      createdAt: '2026-12-20T12:00:00.000Z',
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.2.0',
        rtcSimplesVersion: '1.2.0',
        disclaimer: CRC_DISCLAIMER,
        simplesEngineVersion: 'rtc-simples-1.2.0',
        regularEngineVersion: 'rtc-regular-1.2.0',
        engineMode: 'http',
      },
    });

    renderView();
    await waitFor(() => {
      expect(screen.getByTestId('simples-compare')).not.toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('simples-compare'));
    await waitFor(() => {
      expect(screen.getByTestId('simples-result')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('simples-client-select'), {
      target: { value: otherClientId },
    });
    await waitFor(() => {
      expect(screen.queryByTestId('simples-result')).not.toBeInTheDocument();
    });
  });
});
