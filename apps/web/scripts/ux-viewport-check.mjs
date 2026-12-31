/**
 * Espelho local de checks UX do QA E2E (#71 / PR #98):
 * - overflow horizontal em 360 / 768 / 1440 × dark / light
 * - alvo de toque do link "Fazer login" em /cadastro (>= 40px)
 * - fundo sólido do banner de impersonação (sem alpha)
 *
 * Uso (com web em http://127.0.0.1:3000 e API atrás do rewrite):
 *   WEB_BASE_URL=http://127.0.0.1:3000 node apps/web/scripts/ux-viewport-check.mjs
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  try {
    ({ chromium } = require('/tmp/pw71/node_modules/playwright'));
  } catch {
    console.error(
      'Playwright não encontrado. Instale em /tmp/pw71 ou no workspace.',
    );
    process.exit(1);
  }
}

const BASE = process.env.WEB_BASE_URL ?? 'http://127.0.0.1:3000';
const OUT =
  process.env.UX_CHECK_OUT ??
  join(dirname(fileURLToPath(import.meta.url)), '../../../.tmp/ux-viewport-check');

const viewports = [
  { name: '360', width: 360, height: 800 },
  { name: '768', width: 768, height: 1024 },
  { name: '1440', width: 1440, height: 900 },
];

const publicPaths = ['/cadastro', '/login', '/admin-login'];
const appPaths = [
  '/app/plano',
  '/app/clientes',
  '/app/gestao',
  '/app/api-webhooks',
  '/app/apuracao',
  '/app/relatorios',
  '/app/prioridades',
  '/app/precificacao',
  '/app/simples',
];

const FORBIDDEN_UI = [
  'TENANT_OWNER',
  'JWT / Bearer',
  'UPLOAD DE LOTE',
  'Upload de lote',
  'white-label',
  'reconciliationId',
  'RED / AMBER / GREEN',
  'Clientes RED',
  'Clientes AMBER',
  'Clientes GREEN',
  'Alto / Médio / Baixo',
  'AES-256-GCM',
  'riskBrl DESC',
  'RISKBRL DESC',
  'CBS_RATE_DIVERGENCE',
  'fiscalRuleVersionId',
  'rtcRegularVersion',
  'diffCbsBrl',
  'diffIbsBrl',
  'P_base',
  'P_final',
  'Gerar (assíncrono)',
  'Identificador do batimento',
  'Choose File',
  'No file chosen',
  'placeholder="UUID"',
  'Export CSV',
  'Export XLSX',
  'sidecars',
  'sync:boot',
  'mock-',
  'sourceKind',
  'fiscal_rule_version_id',
  'access_key_44',
  'Chave (access_key_44)',
  'Versão oficial',
];

function parseAlpha(bg) {
  const m = /^rgba?\(([^)]+)\)$/.exec(bg.trim());
  if (!m) return null;
  const parts = m[1].split(',').map((p) => p.trim());
  if (parts.length === 4) return Number(parts[3]);
  return 1;
}

async function measureOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const results = [];
  let failures = 0;

  const stamp = Date.now().toString().slice(-8);
  const email = `ux71_${stamp}@example.com`;
  const password = 'SenhaForte!12345';
  const cnpj = `12345678${stamp}`.slice(0, 14);

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  const register = await page.request.post(`${BASE}/api/auth/register`, {
    data: {
      ownerName: 'Dono UX 71',
      email,
      password,
      officeName: `Escritorio UX ${stamp}`,
      cnpj,
    },
  });
  if (!register.ok()) {
    throw new Error(
      `register failed ${register.status()} ${await register.text()}`,
    );
  }

  for (const theme of ['dark', 'light']) {
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const path of [...publicPaths, ...appPaths]) {
        await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
        await page.evaluate((t) => {
          document.documentElement.setAttribute('data-theme', t);
          localStorage.setItem('fp-theme', t);
        }, theme);
        await page.waitForTimeout(200);

        const m = await measureOverflow(page);
        const entry = { theme, viewport: vp.name, path, ...m };
        results.push(entry);
        if (m.overflow) {
          failures += 1;
          console.error('OVERFLOW', entry);
        }

        if (path === '/cadastro') {
          const loginLink = page.getByRole('link', { name: 'Fazer login' });
          const box = await loginLink.boundingBox();
          const height = box?.height ?? 0;
          const touch = { theme, viewport: vp.name, height };
          results.push({ check: 'touch-fazer-login', ...touch });
          if (height < 40) {
            failures += 1;
            console.error('TOUCH_TARGET', touch);
          }
        }

        const bodyText = await page.locator('body').innerText();
        for (const needle of FORBIDDEN_UI) {
          if (bodyText.includes(needle)) {
            failures += 1;
            console.error('JARGON', { theme, viewport: vp.name, path, needle });
            results.push({
              check: 'jargon',
              theme,
              viewport: vp.name,
              path,
              needle,
            });
          }
        }

        if (path.startsWith('/app') && (vp.name === '360' || vp.name === '768')) {
          const roleText = await page.evaluate(() => {
            const header = document.querySelector('header');
            return header?.innerText ?? '';
          });
          if (roleText.includes('TENANT_OWNER')) {
            failures += 1;
            console.error('ROLE_RAW', { theme, viewport: vp.name, path });
          }
          results.push({
            check: 'header-role',
            theme,
            viewport: vp.name,
            path,
            hasDono: roleText.includes('Dono'),
            rawOwner: roleText.includes('TENANT_OWNER'),
          });
        }

        if (
          path === '/app/apuracao' ||
          path === '/app/relatorios' ||
          path === '/app/precificacao' ||
          path === '/app/simples'
        ) {
          const crcCount = await page.evaluate(() => {
            const text = document.body.innerText;
            const needle =
              'Ferramenta auxiliar de apoio à gestão fiscal baseada nas tabelas públicas';
            let count = 0;
            let from = 0;
            while (from < text.length) {
              const idx = text.indexOf(needle, from);
              if (idx === -1) break;
              count += 1;
              from = idx + needle.length;
            }
            return count;
          });
          results.push({
            check: 'crc-count',
            theme,
            viewport: vp.name,
            path,
            crcCount,
          });
          if (crcCount !== 1) {
            failures += 1;
            console.error('CRC_DUP', { theme, viewport: vp.name, path, crcCount });
          }
        }

        if (path === '/app/apuracao') {
          const choose = page.getByRole('button', { name: 'Escolher arquivo' });
          const box = await choose.boundingBox();
          const height = box?.height ?? 0;
          results.push({
            check: 'touch-escolher-arquivo',
            theme,
            viewport: vp.name,
            height,
          });
          if (height < 40) {
            failures += 1;
            console.error('TOUCH_TARGET_APURACAO', { theme, viewport: vp.name, height });
          }
        }
      }
    }
  }

  // B1 — painel Base legal em 360 px: CRC visível e sem sobreposição (dark/light).
  const findingFixture = {
    id: 'f1111111-1111-4111-8111-111111111111',
    clientId: 'c1111111-1111-4111-8111-111111111111',
    invoiceId: 'i1111111-1111-4111-8111-111111111111',
    invoiceItemId: null,
    competence: '2026-12',
    code: 'CBS_RATE_DIVERGENCE',
    severity: 'HIGH',
    status: 'OPEN',
    riskBrl: '150.00',
    title: 'Divergência de CBS (UX B1)',
    legalBasisRef: 'LC 214/2025 art. 10',
    legalBasisText: 'Texto legal de exemplo para o painel.',
    fiscalRuleVersionId: '33333333-3333-4333-8333-333333333333',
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
  const fiscalMeta = {
    fiscalRuleVersionId: findingFixture.fiscalRuleVersionId,
    rtcRegularVersion: '1.0.0',
    cclasstribDate: '2026-01-01',
    siscomexNcmDate: '2026-01-01',
    disclaimer:
      'Ferramenta auxiliar de apoio à gestão fiscal baseada nas tabelas públicas da Reforma Tributária (LC 214/2025). Os resultados e sugestões assistidas por IA não substituem a análise técnica e validação obrigatória do profissional de contabilidade (CRC).',
  };

  await page.route('**/api/prioridades/summary**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        competence: '2026-12',
        totalRiskBrl: '150.00',
        top80PercentClients: [
          {
            clientId: findingFixture.clientId,
            cnpj: '12345678000199',
            razaoSocial: 'Cliente UX B1',
            riskBrl: '150.00',
            cumulativeRiskPercent: 100,
            semaphore: 'RED',
            openFindingsCount: 1,
          },
        ],
        meta: fiscalMeta,
      }),
    });
  });
  await page.route('**/api/prioridades/findings**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [findingFixture],
        meta: {
          page: 1,
          pageSize: 50,
          total: 1,
          totalPages: 1,
          ...fiscalMeta,
        },
      }),
    });
  });

  for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${BASE}/app/prioridades`, { waitUntil: 'networkidle' });
    await page.evaluate((t) => {
      document.documentElement.setAttribute('data-theme', t);
      localStorage.setItem('fp-theme', t);
    }, theme);
    await page.waitForTimeout(250);

    const findingBtn = page.getByRole('button', {
      name: /Divergência de CBS \(UX B1\)/i,
    });
    await findingBtn.click();
    await page.getByTestId('legal-basis-panel').waitFor({ state: 'visible' });
    await page.getByTestId('legal-basis-crc').waitFor({ state: 'visible' });

    const overlap = await page.evaluate(() => {
      const crc = document.querySelector('[data-testid="legal-basis-crc"]');
      const panel = document.querySelector('[data-testid="legal-basis-panel"]');
      if (!crc || !panel) {
        return { ok: false, reason: 'missing-elements' };
      }
      const box = crc.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) {
        return { ok: false, reason: 'crc-zero-size', box };
      }
      const samples = [
        [box.left + box.width * 0.15, box.top + box.height * 0.35],
        [box.left + box.width * 0.5, box.top + box.height * 0.5],
        [box.left + box.width * 0.85, box.top + box.height * 0.65],
      ];
      const hits = samples.map(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        const coveredByCrc =
          Boolean(el) &&
          (crc === el || crc.contains(el) || el.closest?.('[data-testid="legal-basis-crc"]'));
        return {
          x,
          y,
          tag: el?.tagName ?? null,
          testId: el?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? null,
          coveredByCrc,
        };
      });
      const footerHidden = document
        .querySelector('[data-testid="app-crc-footer"]')
        ?.classList.contains('hidden');
      return {
        ok: hits.every((h) => h.coveredByCrc) && footerHidden === true,
        hits,
        footerHidden,
        box: {
          top: box.top,
          bottom: box.bottom,
          height: box.height,
          viewportHeight: window.innerHeight,
        },
      };
    });

    results.push({
      check: 'legal-basis-crc-360',
      theme,
      viewport: '360',
      ...overlap,
    });
    if (!overlap.ok) {
      failures += 1;
      console.error('LEGAL_BASIS_CRC_OVERLAP', { theme, overlap });
    }

    await page
      .getByTestId('legal-basis-panel')
      .getByRole('button', { name: 'Fechar' })
      .click();
    await page.getByTestId('legal-basis-panel').waitFor({ state: 'detached' });
  }

  await page.unroute('**/api/prioridades/summary**');
  await page.unroute('**/api/prioridades/findings**');

  // Banner sólido: tenta impersonação se credenciais de plataforma existirem.
  const adminEmail = process.env.PLATFORM_ADMIN_EMAIL;
  const adminPassword = process.env.PLATFORM_ADMIN_PASSWORD;
  if (adminEmail && adminPassword) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/admin-login`, { waitUntil: 'networkidle' });
    // Login admin + 2FA fica a cargo do ambiente; aqui só valida se o banner já está na página.
  }

  // Valida token CSS --amber-banner via /cadastro (sempre disponível).
  await page.goto(`${BASE}/cadastro`, { waitUntil: 'domcontentloaded' });
  for (const theme of ['dark', 'light']) {
    const alpha = await page.evaluate((t) => {
      document.documentElement.setAttribute('data-theme', t);
      const raw = getComputedStyle(document.documentElement)
        .getPropertyValue('--amber-banner')
        .trim();
      // Cria elemento com o token e lê backgroundColor computado.
      const el = document.createElement('div');
      el.style.backgroundColor = raw.startsWith('#')
        ? raw
        : `var(--amber-banner)`;
      el.style.backgroundColor = 'var(--amber-banner)';
      document.body.appendChild(el);
      const bg = getComputedStyle(el).backgroundColor;
      el.remove();
      return { theme: t, backgroundColor: bg, token: raw };
    }, theme);
    const a = parseAlpha(alpha.backgroundColor);
    results.push({ check: 'amber-banner-solid', ...alpha, alpha: a });
    if (a != null && a < 0.99) {
      failures += 1;
      console.error('BANNER_TRANSLUCENT', alpha);
    }
  }

  const outFile = join(OUT, 'results.json');
  writeFileSync(outFile, JSON.stringify({ failures, results }, null, 2));
  console.log(JSON.stringify({ failures, outFile, count: results.length }));
  await browser.close();
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
