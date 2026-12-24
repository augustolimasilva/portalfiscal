import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthMeResponse } from '@/lib/api/types';
import type { CatalogItem } from '@/lib/api/types-fiscal';

vi.mock('@/lib/api/clients', () => ({
  clientsApi: {
    list: vi.fn(),
  },
}));

vi.mock('@/lib/api/catalog', () => ({
  catalogApi: {
    list: vi.fn(),
    classify: vi.fn(),
    approve: vi.fn(),
  },
}));

import { catalogApi } from '@/lib/api/catalog';
import { clientsApi } from '@/lib/api/clients';

import { CatalogoView } from './catalogo-view';

const clientId = '11111111-1111-1111-1111-111111111111';
const catalogId = '22222222-2222-2222-2222-222222222222';

function me(overrides?: Partial<AuthMeResponse>): AuthMeResponse {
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
      aiCreditsUsed: 12,
      aiCreditsMax: 100,
    },
    ...overrides,
  };
}

const catalogItem = (status: CatalogItem['status']): CatalogItem => ({
  id: catalogId,
  clientId,
  ncm: '22030000',
  cfopDefault: '5102',
  sampleDescription: 'Cerveja artesanal',
  suggestedCst: '000',
  suggestedCclasstrib: '000001',
  aiConfidence: 88,
  aiExplanation: 'Sugestão assistida',
  legalBasisRef: 'LC 214/2025 art. 10',
  approvedCst: null,
  approvedCclasstrib: null,
  approvedBy: null,
  approvedAt: null,
  status,
  fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
  occurrencesCount: 4,
  totalVolumeBrl: '1500.00',
});

function renderView(auth: AuthMeResponse = me()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<CatalogoView me={auth} />, { wrapper });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CatalogoView (#32)', () => {
  it('lista itens, destaca MANUAL_REVIEW e inicializa com clients[0]', async () => {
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
    vi.mocked(catalogApi.list).mockResolvedValue({
      data: [catalogItem('MANUAL_REVIEW')],
      meta: {
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId(`catalog-row-${catalogId}`)).toBeInTheDocument();
    });

    expect(catalogApi.list).toHaveBeenCalledWith(
      expect.objectContaining({ clientId }),
    );
    expect(
      screen.getAllByTestId('catalog-status-MANUAL_REVIEW')[0],
    ).toHaveTextContent(/Revisão manual/i);
    expect(screen.getByTestId('ai-credits-balance')).toHaveTextContent(
      '12 / 100 créditos de IA',
    );
    expect(screen.getByTestId('catalog-client-select')).toHaveValue(clientId);
    expect(
      screen.getAllByTestId(`catalog-ai-explanation-${catalogId}`)[0],
    ).toHaveTextContent('Sugestão assistida');
  });

  it('classifica com IA e trata 402 AI_CREDITS_INSUFFICIENT', async () => {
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
    vi.mocked(catalogApi.list).mockResolvedValue({
      data: [catalogItem('PENDING_AI')],
      meta: {
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });
    vi.mocked(catalogApi.classify).mockRejectedValue({
      code: 'AI_CREDITS_INSUFFICIENT',
      message: 'Créditos insuficientes',
      correlationId: 'corr-1',
      status: 402,
    });

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId(`classify-${catalogId}`)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId(`classify-${catalogId}`));

    await waitFor(() => {
      expect(screen.getByTestId('ai-credits-insufficient')).toHaveTextContent(
        /Créditos de IA esgotados/i,
      );
    });
  });

  it('aprova classificação gravando APPROVED', async () => {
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
    vi.mocked(catalogApi.list).mockResolvedValue({
      data: [catalogItem('AI_SUGGESTED')],
      meta: {
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });
    vi.mocked(catalogApi.approve).mockResolvedValue({
      id: catalogId,
      status: 'APPROVED',
      approvedCst: '000',
      approvedCclasstrib: '000001',
      approvedBy: 'u1',
      approvedAt: '2026-12-20T12:00:00.000Z',
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId(`approve-${catalogId}`)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId(`approve-${catalogId}`));
    expect(screen.getByTestId('approve-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-approve'));

    await waitFor(() => {
      expect(catalogApi.approve).toHaveBeenCalledWith(catalogId, {
        approvedCst: '000',
        approvedCclasstrib: '000001',
      });
    });
  });

  it('informa lote enfileirado e revisão manual sem sugestão', async () => {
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
    vi.mocked(catalogApi.list).mockResolvedValue({
      data: [catalogItem('PENDING_AI')],
      meta: {
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    vi.mocked(catalogApi.classify).mockResolvedValueOnce({
      catalogId,
      status: 'MANUAL_REVIEW',
      suggestion: null,
      cacheHit: false,
      credits: 0,
      llmCalls: 0,
      candidates: [],
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    renderView();

    await waitFor(() => {
      expect(screen.getByTestId(`classify-${catalogId}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`classify-${catalogId}`));
    await waitFor(() => {
      expect(screen.getByTestId('classify-notice')).toHaveTextContent(
        /revisão manual/i,
      );
    });

    cleanup();
    vi.mocked(catalogApi.classify).mockResolvedValueOnce({
      accepted: true,
      jobId: 'job-1',
      catalogCount: 1,
      meta: {
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    renderView();
    await waitFor(() => {
      expect(screen.getByTestId(`catalog-row-${catalogId}`)).toBeInTheDocument();
    });
    fireEvent.click(
      screen.getAllByRole('checkbox', { name: /Selecionar 22030000/i })[0]!,
    );
    fireEvent.click(screen.getByTestId('classify-batch'));
    await waitFor(() => {
      expect(screen.getByTestId('classify-notice')).toHaveTextContent(
        /enfileirada/i,
      );
    });
  });

  it('bloqueia mutações em READ_ONLY e VIEWER', async () => {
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
    vi.mocked(catalogApi.list).mockResolvedValue({
      data: [catalogItem('AI_SUGGESTED')],
      meta: {
        page: 1,
        pageSize: 50,
        total: 1,
        totalPages: 1,
        fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
        rtcRegularVersion: '1.0.0',
        disclaimer: 'disclaimer',
      },
    });

    const viewer = me();
    viewer.user.role = 'VIEWER';
    const { unmount } = renderView(viewer);

    await waitFor(() => {
      expect(screen.getByTestId(`classify-${catalogId}`)).toBeDisabled();
    });
    expect(screen.getByTestId('viewer-ai-locked')).toBeInTheDocument();
    unmount();

    const readOnly = me({
      impersonation: {
        id: 'i1',
        platformUserName: 'Suporte',
        mode: 'READ_ONLY',
        expiresAt: new Date().toISOString(),
        reason: 'ticket-12345',
      },
    });
    renderView(readOnly);

    await waitFor(() => {
      expect(screen.getByTestId(`approve-${catalogId}`)).toBeDisabled();
    });
    expect(screen.getByTestId('read-only-notice')).toBeInTheDocument();
  });
});
