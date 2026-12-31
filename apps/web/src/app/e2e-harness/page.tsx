'use client';

import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { notFound, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';

import { AdminShell } from '@/components/admin/admin-shell';
import { AdminDashboardView } from '@/components/admin/admin-dashboard-view';
import { ApiKeysView } from '@/components/api-webhooks/api-keys-view';
import { AppShell } from '@/components/app/app-shell';
import { ApuracaoView } from '@/components/apuracao/apuracao-view';
import { LegalBasisPanel } from '@/components/pareto/legal-basis-panel';
import { PlanoView } from '@/components/plano/plano-view';
import { RelatoriosView } from '@/components/relatorios/relatorios-view';
import type { AuthMeResponse, PlatformMeResponse } from '@/lib/api/types';
import type { FiscalFinding } from '@/lib/api/types-fiscal';

/**
 * Harness só para Playwright (#72). Em builds sem NEXT_PUBLIC_E2E_HARNESS=1
 * responde 404 — não entra na superfície pública de produção.
 */
const ENABLED = process.env.NEXT_PUBLIC_E2E_HARNESS === '1';

const meOwner: AuthMeResponse = {
  user: {
    id: 'e2e-user',
    name: 'Dono E2E',
    email: 'dono.e2e@example.com',
    role: 'TENANT_OWNER',
    totpEnabled: false,
  },
  tenant: {
    id: 'e2e-tenant',
    name: 'Escritório E2E',
    cnpj: '11222333000181',
    status: 'ACTIVE',
    openQueueEnabled: false,
    planCode: 'starter',
    accessLevel: 'FULL',
  },
  quotas: {
    clientsUsed: 1,
    clientsMax: 10,
    xmlsMonthUsed: 2,
    xmlsMonthMax: 1000,
    aiCreditsUsed: 5,
    aiCreditsMax: 100,
  },
};

const mePlatform: PlatformMeResponse = {
  user: {
    id: 'e2e-platform',
    name: 'Super Admin',
    email: 'super@fiscopulse.internal',
    role: 'PLATFORM_SUPER_ADMIN',
    totpEnabled: true,
    lastLoginAt: '2026-12-31T12:00:00.000Z',
  },
};

const finding: FiscalFinding = {
  id: 'e2e-finding',
  clientId: 'e2e-client',
  invoiceId: 'e2e-invoice',
  invoiceItemId: null,
  competence: '2026-12',
  code: 'CBS_RATE_DIVERGENCE',
  severity: 'HIGH',
  status: 'OPEN',
  riskBrl: '150.00',
  title: 'Divergência de CBS',
  legalBasisRef: 'LC 214/2025 art. 10',
  legalBasisText: 'Texto legal de exemplo para o painel Base legal.',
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
  },
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function Screen() {
  const params = useSearchParams();
  const screen = params.get('screen') ?? 'plano';
  const theme = params.get('theme') === 'light' ? 'light' : 'dark';
  const panelOpen = params.get('panel') === 'open';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  if (screen === 'admin') {
    return (
      <AdminShell me={mePlatform}>
        <AdminDashboardView />
      </AdminShell>
    );
  }

  let body: ReactNode;
  switch (screen) {
    case 'api-keys':
      body = <ApiKeysView me={meOwner} />;
      break;
    case 'relatorios':
      body = <RelatoriosView me={meOwner} />;
      break;
    case 'apuracao':
      body = <ApuracaoView me={meOwner} />;
      break;
    case 'base-legal':
      body = (
        <div className="relative min-h-[70vh]">
          <p className="text-sm text-text2">Prioridades (harness)</p>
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
              clientId: 'e2e-client',
              cnpj: '12345678000199',
              razaoSocial: 'Cliente E2E',
              riskBrl: '150.00',
              cumulativeRiskPercent: 55,
              semaphore: 'RED',
              openFindingsCount: 1,
            }}
            open={panelOpen}
            onClose={() => undefined}
            readOnly={false}
            aiLocked={false}
            onStatusChange={() => undefined}
          />
        </div>
      );
      break;
    case 'plano':
    default:
      body = <PlanoView me={meOwner} />;
      break;
  }

  return <AppShell me={meOwner}>{body}</AppShell>;
}

function HarnessInner() {
  if (!ENABLED) {
    notFound();
  }
  return (
    <Providers>
      <div data-testid="e2e-harness">
        <Screen />
      </div>
    </Providers>
  );
}

export default function E2eHarnessPage() {
  return (
    <Suspense fallback={<p>Carregando harness…</p>}>
      <HarnessInner />
    </Suspense>
  );
}
