import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FiscalFinding } from '@/lib/api/types-fiscal';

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

afterEach(() => {
  cleanup();
});

describe('LegalBasisPanel (#21)', () => {
  it('exibe CRC_DISCLAIMER sempre visível e botões Em breve desabilitados', () => {
    render(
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
        onStatusChange={() => undefined}
      />,
    );

    expect(screen.getByTestId('crc-disclaimer')).toHaveTextContent(
      CRC_DISCLAIMER,
    );
    expect(screen.getByTestId('pareto-80-tag')).toHaveTextContent(
      'Faixa Pareto 80%',
    );
    expect(screen.getByText('LC 214/2025 art. 10')).toBeInTheDocument();
    expect(screen.getByText('Declarado vs. Recalculado')).toBeInTheDocument();

    const ai = screen.getByTestId('explain-ai-soon');
    const alert = screen.getByTestId('alert-whatsapp-soon');
    expect(ai).toBeDisabled();
    expect(alert).toBeDisabled();
    expect(ai).toHaveTextContent(/Em breve/i);
    expect(alert).toHaveTextContent(/Em breve/i);
  });

  it('bloqueia PATCH de status em sessão READ_ONLY', () => {
    const onStatusChange = vi.fn();
    render(
      <LegalBasisPanel
        finding={finding}
        meta={null}
        open
        onClose={() => undefined}
        readOnly
        onStatusChange={onStatusChange}
      />,
    );

    const resolved = screen.getByTestId('finding-status-RESOLVED');
    expect(resolved).toBeDisabled();
    fireEvent.click(resolved);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(
      screen.getByText(/somente leitura/i),
    ).toBeInTheDocument();
  });
});
