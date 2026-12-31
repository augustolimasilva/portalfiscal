import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { expect, type Page } from '@playwright/test';

export const VIEWPORTS = [
  { name: 'mobile', width: 360, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

export const THEMES = ['dark', 'light'] as const;

export type HarnessScreen =
  | 'plano'
  | 'api-keys'
  | 'admin'
  | 'relatorios'
  | 'apuracao'
  | 'base-legal';

/** Telas do portal (AppShell) — CRC via `app-crc-*` (#99). */
export const APP_SHELL_SCREENS: HarnessScreen[] = [
  'plano',
  'api-keys',
  'relatorios',
  'apuracao',
  'base-legal',
];

/** Telas do backoffice (AdminShell) — CRC via `admin-crc-*`. */
export const ADMIN_SHELL_SCREENS: HarnessScreen[] = ['admin'];

/** Intercepta APIs usadas pelas telas do harness (sem rede externa). */
export async function mockHarnessApis(page: Page): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/api/tenants/billing') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          plan: {
            code: 'starter',
            name: 'Starter',
            priceCents: 9900,
            maxClients: 10,
            maxXmlsMonth: 1000,
            maxAiCredits: 100,
          },
          effectiveLimits: {
            maxClients: 10,
            maxXmlsMonth: 1000,
            maxAiCredits: 100,
            overridden: false,
          },
          tenantStatus: 'ACTIVE',
          trialEndsAt: null,
          subscription: {
            status: 'ACTIVE',
            currentPeriodEnd: '2027-01-31T00:00:00.000Z',
            asaasSubId: 'sub_mock',
          },
          quotas: {
            clientsUsed: 1,
            clientsMax: 10,
            xmlsMonthUsed: 2,
            xmlsMonthMax: 1000,
            aiCreditsUsed: 5,
            aiCreditsMax: 100,
          },
          invoices: [
            {
              id: 'inv1',
              status: 'CONFIRMED',
              valueCents: 9900,
              dueDate: '2026-12-01',
              invoiceUrl: 'https://asaas.test/i/1',
              nfseUrl: 'https://asaas.test/nfse/1',
            },
          ],
          availablePlans: [
            {
              code: 'starter',
              name: 'Starter',
              priceCents: 9900,
              maxClients: 10,
              maxXmlsMonth: 1000,
              maxAiCredits: 100,
            },
          ],
        }),
      });
      return;
    }

    if (url.includes('/api/api-keys') && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'key-1',
              name: 'Produção',
              keyPrefix: 'fp_live_abcd1234',
              scopes: ['audits:read'],
              rateLimitRpm: 120,
              lastUsedAt: null,
              revokedAt: null,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
        }),
      });
      return;
    }

    if (url.includes('/api/admin/dashboard')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          mrrCents: 9900,
          tenants: {
            active: 2,
            trial: 1,
            delinquent: 0,
            pastDue: 0,
            suspended: 0,
          },
          usage: {
            xmlsMonth: 10,
            aiCreditsMonth: 3,
            monthStart: '2026-12-01T03:00:00.000Z',
            monthEnd: '2027-01-01T03:00:00.000Z',
          },
          queues: [],
        }),
      });
      return;
    }

    if (url.includes('/api/clients')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'e2e-client',
              cnpj: '12345678000199',
              razaoSocial: 'Cliente E2E',
              taxRegime: 'LUCRO_PRESUMIDO',
              active: true,
            },
          ],
          meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
        }),
      });
      return;
    }

    if (url.includes('/api/reports')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [],
          meta: {
            page: 1,
            pageSize: 20,
            total: 0,
            totalPages: 0,
            fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
            rtcRegularVersion: '1.0.0',
            disclaimer: 'Ferramenta auxiliar',
          },
        }),
      });
      return;
    }

    if (url.includes('/api/reconciliations')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [],
          meta: {
            page: 1,
            pageSize: 20,
            total: 0,
            totalPages: 0,
            fiscalRuleVersionId: '33333333-3333-3333-3333-333333333333',
            rtcRegularVersion: '1.0.0',
            disclaimer: 'Ferramenta auxiliar',
          },
        }),
      });
      return;
    }

    if (url.includes('/api/ai/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });
}

export async function openHarness(
  page: Page,
  screen: HarnessScreen,
  theme: (typeof THEMES)[number],
  options?: { panelOpen?: boolean },
): Promise<void> {
  await mockHarnessApis(page);
  const panel = options?.panelOpen ? '&panel=open' : '';
  await page.goto(`/e2e-harness?screen=${screen}&theme=${theme}${panel}`, {
    waitUntil: 'networkidle',
  });
  await expect(page.getByTestId('e2e-harness')).toBeVisible();
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    return {
      doc: doc.scrollWidth - doc.clientWidth,
      body: body.scrollWidth - body.clientWidth,
    };
  });
  expect(overflow.doc, 'html overflow-x').toBeLessThanOrEqual(1);
  expect(overflow.body, 'body overflow-x').toBeLessThanOrEqual(1);
}

export type CrcShellKind = 'app' | 'admin';

/**
 * CRC visível sem sobreposição (painel Base legal fechado no harness).
 * AppShell: `app-crc-*` (#99). AdminShell: `admin-crc-*`.
 * Overlay 360px com painel aberto: `ux-viewport-check.mjs` (#99).
 */
export async function assertCrcVisibleWithoutOverlap(
  page: Page,
  shell: CrcShellKind = 'app',
): Promise<void> {
  const snippet = CRC_DISCLAIMER.slice(0, 40);
  const disclaimerTestId =
    shell === 'admin' ? 'admin-crc-disclaimer' : 'app-crc-disclaimer';
  const footerTestId =
    shell === 'admin' ? 'admin-crc-footer' : 'app-crc-footer';

  const crc = page
    .getByTestId(disclaimerTestId)
    .or(page.getByTestId(footerTestId))
    .or(page.getByRole('contentinfo').filter({ hasText: snippet }))
    .or(page.locator('footer').filter({ hasText: snippet }))
    .first();
  await expect(crc).toBeVisible({ timeout: 5_000 });
  await expect(crc).toContainText(snippet);
  if (shell === 'app') {
    await expect(page.getByTestId('legal-basis-crc')).toHaveCount(0);
  }

  const hit = await page.evaluate(
    ({ textSnippet, disclaimerId, footerId }) => {
      const el =
        document.querySelector(`[data-testid="${disclaimerId}"]`) ??
        document.querySelector(`[data-testid="${footerId}"]`) ??
        Array.from(
          document.querySelectorAll('footer, [role="contentinfo"]'),
        ).find((f) => f.textContent?.includes(textSnippet)) ??
        null;
      if (!el) return { ok: false, reason: 'missing' };
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = el.getBoundingClientRect();
      const x = Math.floor(rect.left + rect.width / 2);
      const y = Math.floor(rect.top + Math.min(rect.height / 2, 12));
      const top = document.elementFromPoint(x, y);
      if (!top) return { ok: false, reason: 'no-top', x, y };
      const inside =
        el.contains(top) ||
        top === el ||
        Boolean(
          top.closest(
            `[data-testid="${disclaimerId}"], [data-testid="${footerId}"], footer, [role="contentinfo"]`,
          ),
        );
      return {
        ok: inside,
        reason: inside ? 'ok' : top.className || top.tagName,
        x,
        y,
      };
    },
    {
      textSnippet: snippet,
      disclaimerId: disclaimerTestId,
      footerId: footerTestId,
    },
  );
  expect(hit.ok, `CRC coberto por ${hit.reason}`).toBe(true);
}

/**
 * Painel Base legal ABERTO em 360px (#99 testids): `legal-basis-crc` visível,
 * sem sobreposição (`elementFromPoint`) e rodapé `app-crc-footer` oculto.
 * Espelha `apps/web/scripts/ux-viewport-check.mjs` (legal-basis-crc-360).
 */
export async function assertLegalBasisOpenCrcVisible(
  page: Page,
): Promise<void> {
  const panel = page.getByTestId('legal-basis-panel');
  const crc = page.getByTestId('legal-basis-crc');
  await expect(panel).toBeVisible({ timeout: 5_000 });
  await expect(crc).toBeVisible({ timeout: 5_000 });
  await expect(crc).toContainText(CRC_DISCLAIMER.slice(0, 40));

  const overlap = await page.evaluate(() => {
    const crcEl = document.querySelector('[data-testid="legal-basis-crc"]');
    const panelEl = document.querySelector('[data-testid="legal-basis-panel"]');
    if (!crcEl || !panelEl) {
      return { ok: false, reason: 'missing-elements' as const };
    }
    const box = crcEl.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      return { ok: false, reason: 'crc-zero-size' as const };
    }
    const samples: Array<[number, number]> = [
      [box.left + box.width * 0.15, box.top + box.height * 0.35],
      [box.left + box.width * 0.5, box.top + box.height * 0.5],
      [box.left + box.width * 0.85, box.top + box.height * 0.65],
    ];
    const hits = samples.map(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      const coveredByCrc = Boolean(
        el &&
          (crcEl === el ||
            crcEl.contains(el) ||
            el.closest?.('[data-testid="legal-basis-crc"]')),
      );
      return {
        coveredByCrc,
        testId:
          el?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? null,
      };
    });
    const footer = document.querySelector('[data-testid="app-crc-footer"]');
    const footerHidden = footer?.classList.contains('hidden') === true;
    return {
      ok: hits.every((h) => h.coveredByCrc) && footerHidden,
      reason: hits.every((h) => h.coveredByCrc)
        ? footerHidden
          ? ('ok' as const)
          : ('footer-visible' as const)
        : ('covered' as const),
      hits,
      footerHidden,
    };
  });

  expect(overlap.ok, `CRC painel aberto: ${overlap.reason}`).toBe(true);
}
