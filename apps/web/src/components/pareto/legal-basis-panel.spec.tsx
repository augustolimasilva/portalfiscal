import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FiscalFinding } from '@/lib/api/types-fiscal';

vi.mock('@/lib/api/ai', () => ({
  aiApi: {
    explainFinding: vi.fn(),
  },
}));

import { aiApi } from '@/lib/api/ai';

import { LegalBasisPanel } from './legal-basis-panel';

const finding: FiscalFinding = {
  id: 'f1',
  clientId: 'c1',
  invoiceId: 'i1',
  invoiceItemId: null,
  competence: '2026-12',
  code: 'CBS_RATE_DIVERGENCE',
  severity: 'HIGH',
  status: 'OPEN',
  riskBrl: '150.00',
  title: 'Divergência de CBS',
  legalBasisRef: 'LC 214/2025 art. 10',
  legalBasisText: 'Texto legal de exemplo.',
  fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  detailsJson: {
    ncm: '22030000',
    declared: { cst: '000', cClassTrib: '000001', cbsBrl: '9.00', ibsBrl: '1.00' },
    recalculated: {
      cbsBrl: '10.00',
      ibsBrl: '2.00',
      cbsRate: '0.9',
      ibsRate: '0.1',
    },
    diffCbsBrl: '1.00',
    riskBrl: '150.00',
    rejectionCode: 'UB35-10',
  },
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

function renderPanel(
  props: Partial<ComponentProps<typeof LegalBasisPanel>> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(
    <LegalBasisPanel
      finding={finding}
      meta={{
        fiscalRuleVersionId: finding.fiscalRuleVersionId,
        rtcRegularVersion: '1.0.0',
        cclasstribDate: '2026-01-01',
        siscomexNcmDate: '2026-01-01',
        disclaimer: CRC_DISCLAIMER,
      }}
      clientRow={{
        clientId: 'c1',
        cnpj: '12345678000199',
        razaoSocial: 'Cliente Demo',
        riskBrl: '150.00',
        cumulativeRiskPercent: 55,
        semaphore: 'RED',
        openFindingsCount: 1,
      }}
      open
      onClose={() => undefined}
      readOnly={false}
      aiLocked={false}
      onStatusChange={() => undefined}
      {...props}
    />,
    { wrapper },
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('LegalBasisPanel (#32)', () => {
  it('oculta mock-… do regime regular fora de development', () => {
    renderPanel({
      meta: {
        fiscalRuleVersionId: finding.fiscalRuleVersionId,
        rtcRegularVersion: 'mock-1.0.0',
        cclasstribDate: '2026-01-01',
        siscomexNcmDate: '2026-01-01',
        disclaimer: CRC_DISCLAIMER,
        engineMode: 'mock',
      },
    });
    expect(screen.getByTestId('legal-basis-regime-version')).toHaveTextContent(
      'Versão de teste',
    );
    expect(screen.queryByText('mock-1.0.0')).not.toBeInTheDocument();
    expect(screen.queryByText('Versão oficial')).not.toBeInTheDocument();
  });

  it('habilita Explicar com IA e abre modal de alerta WhatsApp/E-mail', async () => {
    vi.mocked(aiApi.explainFinding).mockResolvedValue({
      findingId: finding.id,
      sent: false,
      draft: {
        plainExplanationPtBr: 'Há divergência na CBS recalculada.',
        actionChecklist: ['Revisar CST', 'Confirmar cClassTrib'],
        whatsappDraftPtBr: 'Olá, identificamos divergência.',
        emailSubjectPtBr: 'Divergência fiscal — revisão necessária',
      },
      meta: {
        fiscalRuleVersionId: finding.fiscalRuleVersionId,
        rtcRegularVersion: '1.0.0',
        disclaimer: CRC_DISCLAIMER,
      },
    });

    renderPanel({ tenantId: 't1' });

    expect(screen.getByTestId('legal-basis-crc')).toBeInTheDocument();
    expect(screen.getByTestId('crc-disclaimer')).toHaveTextContent(
      CRC_DISCLAIMER,
    );
    expect(screen.getByTestId('legal-basis-crc').className).toMatch(
      /desktop:hidden/,
    );
    expect(screen.getByText('Alíquota de CBS divergente')).toBeInTheDocument();
    expect(screen.queryByText('CBS_RATE_DIVERGENCE')).not.toBeInTheDocument();
    expect(screen.getByText('Versão das regras')).toBeInTheDocument();
    expect(screen.getByText('Regime regular')).toBeInTheDocument();
    expect(screen.getByTestId('legal-basis-regime-version')).toHaveTextContent(
      '1.0.0',
    );
    expect(screen.getByTestId('legal-basis-vigencia')).toHaveTextContent(
      'a partir de 01/01/2026',
    );
    expect(screen.getByTestId('legal-basis-vigencia')).not.toHaveTextContent(
      '— —',
    );
    expect(screen.queryByText('fiscalRuleVersionId')).not.toBeInTheDocument();
    expect(screen.queryByText('rtcRegularVersion')).not.toBeInTheDocument();
    expect(screen.queryByText('diffCbsBrl')).not.toBeInTheDocument();
    expect(screen.getByText('Diferença de CBS (R$)')).toBeInTheDocument();
    const ai = screen.getByTestId('explain-ai');
    const alert = screen.getByTestId('alert-whatsapp-email');
    expect(ai).not.toBeDisabled();
    expect(alert).not.toBeDisabled();
    expect(alert).toHaveTextContent(/Enviar Alerta WhatsApp\/E-mail/i);

    fireEvent.click(ai);

    await waitFor(() => {
      expect(screen.getByTestId('explain-ai-result')).toHaveTextContent(
        'Há divergência na CBS recalculada.',
      );
    });
    expect(screen.getByText('Revisar CST')).toBeInTheDocument();
    expect(
      screen.getByText('Divergência fiscal — revisão necessária'),
    ).toBeInTheDocument();
    expect(aiApi.explainFinding).toHaveBeenCalledWith(finding.id);

    fireEvent.click(alert);
    expect(screen.getByTestId('alert-confirm-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('alert-cancel'));
    expect(screen.queryByTestId('alert-confirm-modal')).not.toBeInTheDocument();
  });

  it('limpa o rascunho de IA ao trocar de achado', async () => {
    vi.mocked(aiApi.explainFinding).mockResolvedValue({
      findingId: finding.id,
      sent: false,
      draft: {
        plainExplanationPtBr: 'Explicação do achado A.',
        actionChecklist: ['Passo A'],
        whatsappDraftPtBr: 'Rascunho A',
        emailSubjectPtBr: 'Assunto A',
      },
      meta: {
        fiscalRuleVersionId: finding.fiscalRuleVersionId,
        rtcRegularVersion: '1.0.0',
        disclaimer: CRC_DISCLAIMER,
      },
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { rerender } = render(
      <LegalBasisPanel
        finding={finding}
        meta={null}
        open
        onClose={() => undefined}
        readOnly={false}
        aiLocked={false}
        onStatusChange={() => undefined}
      />,
      { wrapper },
    );

    fireEvent.click(screen.getByTestId('explain-ai'));
    await waitFor(() => {
      expect(screen.getByTestId('explain-ai-result')).toHaveTextContent(
        'Explicação do achado A.',
      );
    });

    const findingB: FiscalFinding = {
      ...finding,
      id: 'f2',
      title: 'Divergência de IBS',
    };
    rerender(
      <LegalBasisPanel
        finding={findingB}
        meta={null}
        open
        onClose={() => undefined}
        readOnly={false}
        aiLocked={false}
        onStatusChange={() => undefined}
      />,
    );

    expect(screen.queryByTestId('explain-ai-result')).not.toBeInTheDocument();
    expect(screen.queryByText('Explicação do achado A.')).not.toBeInTheDocument();
    expect(screen.getByText('Divergência de IBS')).toBeInTheDocument();
  });

  it('bloqueia Explicar com IA em READ_ONLY/VIEWER e PATCH em readOnly', () => {
    const onStatusChange = vi.fn();
    renderPanel({
      readOnly: true,
      aiLocked: true,
      alertLocked: true,
      onStatusChange,
    });

    expect(screen.getByTestId('explain-ai')).toBeDisabled();
    expect(screen.getByTestId('explain-ai-locked')).toBeInTheDocument();
    expect(screen.getByTestId('alert-whatsapp-email')).toBeDisabled();
    expect(screen.getByTestId('alert-locked')).toBeInTheDocument();
    const resolved = screen.getByTestId('finding-status-RESOLVED');
    expect(resolved).toBeDisabled();
    fireEvent.click(resolved);
    expect(onStatusChange).not.toHaveBeenCalled();
  });
});
