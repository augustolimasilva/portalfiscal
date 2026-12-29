#!/usr/bin/env node
/**
 * Gravação v3 — sem legendas overlaid na página (só SRT queimado depois).
 * Segue timeline.json do TTS e executa o fluxo completo com upload ZIP ao vivo.
 */
import { createRequire } from 'node:module';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFromApi = createRequire(path.join(root, 'apps/api/package.json'));
const { generateSync } = requireFromApi('otplib');

const BASE = process.env.APP_URL ?? 'http://127.0.0.1:3000';
const outDir = path.join(root, 'scripts/demo/.runtime/recording-v3');
const ttsDir = path.join(root, 'scripts/demo/.runtime/tts-v3');
mkdirSync(outDir, { recursive: true });

const creds = JSON.parse(
  readFileSync(path.join(root, 'scripts/demo/.runtime/demo-credentials.json'), 'utf8'),
);
const timeline = JSON.parse(readFileSync(path.join(ttsDir, 'timeline.json'), 'utf8'));

const requireFromDb = createRequire(
  path.join(root, 'packages/database/package.json'),
);
const { PrismaClient } = requireFromDb('@prisma/client');

function section(id) {
  const row = timeline.sections.find((s) => s.id === id);
  if (!row) throw new Error(`Seção TTS ausente: ${id}`);
  return row;
}

async function expectEnabled(locator, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const disabled = await locator.isDisabled().catch(() => true);
    if (!disabled) return;
    await locator.page().waitForTimeout(150);
  }
  throw new Error('controle permanece desabilitado');
}

async function markReportSentWhatsapp(reportId) {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error('DATABASE_MIGRATION_URL ausente');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await prisma.report.update({
      where: { id: reportId },
      data: { deliveryStatus: 'SENT_WHATSAPP' },
    });
  } finally {
    await prisma.$disconnect();
  }
}

async function titleCard(page, title, subtitle, holdMs = 2800) {
  await page.evaluate(
    ({ title, subtitle }) => {
      let el = document.getElementById('demo-titlecard');
      if (!el) {
        el = document.createElement('div');
        el.id = 'demo-titlecard';
        el.setAttribute(
          'style',
          [
            'position:fixed',
            'inset:0',
            'z-index:2147483647',
            'display:flex',
            'flex-direction:column',
            'align-items:center',
            'justify-content:center',
            'gap:14px',
            'background:radial-gradient(circle at 30% 20%, #16324f 0%, #0b1220 55%, #070b12 100%)',
            'color:#f4f7fb',
            'font-family:"DejaVu Sans",Segoe UI,sans-serif',
            'text-align:center',
            'padding:24px',
            'pointer-events:none',
          ].join(';'),
        );
        document.body.appendChild(el);
      }
      el.innerHTML = `
        <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#8ec5ff;font-weight:700">PortalFiscal</div>
        <div style="font-size:40px;font-weight:800;line-height:1.15;max-width:920px">${title}</div>
        <div style="font-size:18px;color:#c7d2e0;max-width:760px;line-height:1.4">${subtitle}</div>
      `;
      el.style.display = 'flex';
    },
    { title, subtitle },
  );
  await page.waitForTimeout(holdMs);
  await page.evaluate(() => {
    const el = document.getElementById('demo-titlecard');
    if (el) el.style.display = 'none';
  });
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
    locale: 'pt-BR',
  });
  const page = await context.newPage();
  const startedAt = Date.now();
  /** @type {{ id: string; startMs: number; endMs: number }[]} */
  const marks = [];

  /**
   * Executa a UI da seção alinhada à duração da fala TTS.
   * Por padrão NÃO estica além de audio+slack (evita trecho mudo/congelado).
   * `minHoldAfterMs`: tempo mínimo após a UI (só se couber no teto).
   * `allowOverrun`: se true, deixa a seção passar do áudio (evitar).
   */
  async function mark(id, fn, { minHoldAfterMs = 0, allowOverrun = false } = {}) {
    const row = section(id);
    const wallStart = Date.now();
    const startMs = wallStart - startedAt;
    const slackMs = 500;
    const hardCap = row.durationMs + slackMs;
    await fn({
      audioMs: row.durationMs,
      remainingMs: () => Math.max(0, hardCap - (Date.now() - wallStart)),
    });
    const elapsed = Date.now() - wallStart;
    let target = hardCap;
    if (minHoldAfterMs > 0) {
      target = Math.max(target, elapsed + minHoldAfterMs);
    }
    if (!allowOverrun) {
      target = Math.min(target, Math.max(elapsed, hardCap));
    }
    if (elapsed < target) {
      await page.waitForTimeout(target - elapsed);
    }
    const endMs = Date.now() - startedAt;
    marks.push({
      id,
      startMs,
      endMs,
      targetMs: target,
      audioMs: row.durationMs,
    });
  }

  // INTRO
  await mark('intro', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await titleCard(
      page,
      'PortalFiscal IBS/CBS',
      'Copiloto fiscal para escritórios — demonstração ponta a ponta',
      3000,
    );
  });

  // LOGIN
  await mark('login', async () => {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await page.fill('#email', creds.ownerEmail);
    await page.fill('#password', creds.ownerPassword);
    await page.click('button[type="submit"]');
    await page.waitForSelector('#totp', { timeout: 15000 });
    await page.fill('#totp', generateSync({ secret: creds.ownerTotpSecret }));
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
  });

  // GESTÃO
  await mark('gestao_before', async () => {
    await page.goto(`${BASE}/app/gestao`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    await page.mouse.wheel(0, 350);
  });

  // CLIENTES + UPLOAD LIVE
  await mark('clientes_upload', async () => {
    await page.goto(`${BASE}/app/clientes`, { waitUntil: 'networkidle' });
    const horiz = page.getByText(/Horizonte/i).first();
    await horiz.click();
    await page.waitForTimeout(800);
    const drop = page.locator('[data-testid="upload-dropzone"]');
    await drop.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.waitForTimeout(Math.floor(section('clientes_upload').durationMs * 0.4));
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(creds.liveZipPath);
  });

  await mark('clientes_sse', async () => {
    const panel = page.locator('[data-testid="batch-progress-panel"]');
    await panel.waitFor({ state: 'visible', timeout: 20000 });
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const text = await panel.innerText();
      if (/100%|Conclu|COMPLETED|conclu/i.test(text)) break;
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(1200);
  });

  // CAPTURA
  await mark('captura', async () => {
    const capture = page.locator('[data-testid="capture-integrations"]');
    if (await capture.count()) {
      await capture.scrollIntoViewIfNeeded();
    }
    if (creds.integrationId) {
      const syncBtn = page.locator(
        `[data-testid="capture-sync-${creds.integrationId}"]`,
      );
      if (await syncBtn.count()) {
        await syncBtn.click({ timeout: 5000 }).catch(() => null);
        await page.waitForTimeout(2500);
      }
    }
  });

  // PRIORIDADES
  await mark('prioridades', async () => {
    await page.goto(`${BASE}/app/prioridades`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, 400);
  });

  // FINDING detail
  await mark('finding', async () => {
    const row = page.getByText(/Horizonte|diverg|CBS|IBS/i).first();
    if (await row.count()) {
      await row.click({ timeout: 5000 }).catch(() => null);
    }
    await page.waitForTimeout(1200);
    const panel = page.locator('[data-testid="legal-basis-panel"]');
    if (await panel.count()) {
      await panel.scrollIntoViewIfNeeded();
    }
    const crc = page.locator('[data-testid="crc-disclaimer"]');
    if (await crc.count()) {
      await crc.first().scrollIntoViewIfNeeded();
    }
  });

  // CATÁLOGO
  await mark('catalogo', async () => {
    await page.goto(`${BASE}/app/catalogo`, { waitUntil: 'networkidle' });
    const select = page.locator('[data-testid="catalog-client-select"]');
    if (await select.count()) {
      await select.selectOption({ value: creds.clients.padaria.id }).catch(
        async () => {
          await select.selectOption({ index: 1 }).catch(() => null);
        },
      );
      await page.waitForTimeout(1200);
    }
  });

  await mark('aprovacao', async () => {
    const approve = page.locator('[data-testid^="approve-"]:visible').first();
    if (await approve.count()) {
      await approve.click({ timeout: 5000 }).catch(() => null);
      const dialog = page.locator('[data-testid="approve-dialog"]');
      await dialog.waitFor({ timeout: 8000 }).catch(() => null);
      const confirm = page.locator('[data-testid="confirm-approve"]');
      if (await confirm.count()) {
        await confirm.click({ timeout: 5000 }).catch(() => null);
        await page.waitForTimeout(1500);
      } else {
        await page.keyboard.press('Escape').catch(() => null);
      }
    }
  });

  // PRECIFICAÇÃO
  await mark('precificacao', async () => {
    await page.goto(`${BASE}/app/precificacao`, { waitUntil: 'networkidle' });
    const client = page.locator('[data-testid="pricing-client-select"]');
    if (await client.count()) {
      await client
        .selectOption({ value: creds.clients.horizonte.id })
        .catch(() => client.selectOption({ index: 1 }));
    }
    const sim = page.locator('[data-testid="pricing-simulate"]');
    if (await sim.count()) {
      await sim.click().catch(() => null);
      await page
        .locator('[data-testid="pricing-result"]')
        .waitFor({ timeout: 12000 })
        .catch(() => null);
    }
  });

  // SIMPLES
  await mark('simples', async () => {
    await page.goto(`${BASE}/app/simples`, { waitUntil: 'networkidle' });
    const client = page.locator('[data-testid="simples-client-select"]');
    if (await client.count()) {
      await client
        .selectOption({ value: creds.clients.padaria.id })
        .catch(() => null);
    }
    const btn = page.locator('[data-testid="simples-compare"]');
    if (await btn.count()) {
      await btn.click().catch(() => null);
      await page
        .locator('[data-testid="simples-result"]')
        .waitFor({ timeout: 12000 })
        .catch(() => null);
    }
  });

  // APURAÇÃO
  await mark('apuracao', async () => {
    await page.goto(`${BASE}/app/apuracao`, { waitUntil: 'networkidle' });
    const client = page.locator('[data-testid="apuracao-client"]');
    if (await client.count()) {
      await client
        .selectOption({ value: creds.clients.horizonte.id })
        .catch(() => null);
      await page.waitForTimeout(1000);
    }
    const hist = page.locator('[data-testid="apuracao-history"]');
    if (await hist.count()) await hist.scrollIntoViewIfNeeded();
    const result = page.locator('[data-testid="apuracao-result"]');
    if (await result.count()) await result.scrollIntoViewIfNeeded();
  });

  async function openRelatoriosHorizonte() {
    await page.goto(`${BASE}/app/relatorios`, { waitUntil: 'networkidle' });
    const clientSelect = page.locator('[data-testid="relatorios-client"]');
    await clientSelect.waitFor({ state: 'visible', timeout: 10000 });
    // Lista padrão cai no 1º cliente (TechNorte); o PDF seed é da Horizonte
    await clientSelect
      .selectOption({ value: creds.clients.horizonte.id })
      .catch(async () => {
        await clientSelect.selectOption({ label: /Horizonte/i }).catch(() => null);
      });
    await page
      .locator('[data-testid="relatorios-history"]')
      .waitFor({ state: 'visible', timeout: 10000 });
  }

  // RELATÓRIOS — PDF já GENERATED no seed; sem loop de reload (evita freeze mudo)
  await mark('relatorio', async ({ remainingMs }) => {
    await openRelatoriosHorizonte();
    const hist = page.locator('[data-testid="relatorios-history"]');
    await hist.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);

    const preview = page.locator('[data-testid="report-preview"]');
    if (await preview.count()) {
      await preview.first().scrollIntoViewIfNeeded();
    }

    const dl = page.locator('[data-testid^="report-download-"]').first();
    await dl.waitFor({ state: 'visible', timeout: 8000 });
    const disabled = await dl.isDisabled().catch(() => true);
    if (!disabled) {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 8000 }).catch(() => null),
        dl.click({ timeout: 4000 }).catch(() => null),
      ]);
      if (download) {
        const dest = path.join(outDir, await download.suggestedFilename());
        await download.saveAs(dest).catch(() => null);
      }
    }

    const left = remainingMs();
    if (left > 400) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(Math.min(800, left / 2));
      await hist.scrollIntoViewIfNeeded();
    }
  });

  // ALERTA — modal real em Relatórios (prévia → confirmar → SENT na lista)
  await mark('alerta', async ({ remainingMs }) => {
    if (!page.url().includes('/app/relatorios')) {
      await openRelatoriosHorizonte();
    } else {
      // Garante filtro Horizonte mesmo se a seção anterior já estava na página
      const clientSelect = page.locator('[data-testid="relatorios-client"]');
      if (await clientSelect.count()) {
        await clientSelect
          .selectOption({ value: creds.clients.horizonte.id })
          .catch(() => null);
      }
    }
    await page.waitForTimeout(400);

    const wa = page.locator('[data-testid^="report-whatsapp-"]').first();
    await wa.waitFor({ state: 'visible', timeout: 10000 });
    await wa.scrollIntoViewIfNeeded();
    await wa.click();
    const modal = page.locator('[data-testid="alert-confirm-modal"]');
    await modal.waitFor({ state: 'visible', timeout: 8000 });

    const recipient = page.locator('[data-testid="alert-recipient"]');
    const current = (await recipient.inputValue().catch(() => '')) || '';
    if (current.trim().length < 3) {
      await recipient.fill('5521988880002');
    }

    // Mostra o modal enquanto a fala descreve o rito
    await page.waitForTimeout(Math.min(2500, Math.max(800, remainingMs() * 0.25)));

    await page.locator('[data-testid="alert-generate-preview"]').click();
    await page
      .locator('[data-testid="alert-body-preview"]')
      .waitFor({ state: 'visible', timeout: 10000 });

    // Hold na prévia (núcleo da narração)
    await page.waitForTimeout(Math.min(4500, Math.max(1200, remainingMs() * 0.4)));

    const confirm = page.locator('[data-testid="alert-confirm-send"]');
    await confirm.waitFor({ state: 'visible', timeout: 5000 });
    await expectEnabled(confirm);
    await confirm.click();
    await modal.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => null);

    // Demo: reflete SENT_WHATSAPP na lista do relatório (enum do produto)
    if (creds.reportId) {
      await markReportSentWhatsapp(creds.reportId).catch(() => null);
    }
    await openRelatoriosHorizonte();
    await page
      .getByText(/Enviado WhatsApp/i)
      .first()
      .waitFor({ state: 'visible', timeout: 10000 });
    const hist = page.locator('[data-testid="relatorios-history"]');
    await hist.scrollIntoViewIfNeeded();
    await page.waitForTimeout(Math.min(1200, remainingMs()));
  });

  // Suporte autorizado — precisa caber login + portal com aviso no topo
  await mark('admin', async ({ remainingMs }) => {
    const logout = page.getByRole('button', { name: /^Sair$/i }).first();
    await logout.waitFor({ state: 'visible', timeout: 12000 });
    await Promise.all([
      page.waitForURL(/\/login/, { timeout: 15000 }),
      logout.click(),
    ]);
    await page.context().clearCookies();

    await page.goto(`${BASE}/admin-login`, { waitUntil: 'networkidle' });
    await page.locator('#email').waitFor({ state: 'visible', timeout: 15000 });
    await page.fill('#email', creds.platformEmail);
    await page.fill('#password', creds.platformPassword);
    await page.getByRole('button', { name: /continuar/i }).click();
    await page.locator('#totp').waitFor({ state: 'visible', timeout: 20000 });
    await page.fill(
      '#totp',
      generateSync({ secret: creds.platformTotpSecret }),
    );
    await page.getByRole('button', { name: /entrar no backoffice/i }).click();
    await page.waitForURL(/\/admin(\/|$)/, { timeout: 20000 });

    await page.locator('#tenantId').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#tenantId').fill(creds.tenantId);
    await page.locator('#reason').fill('Demo walkthrough ticket DEMO-2026-v3');
    await page.getByRole('button', { name: /iniciar impersonação/i }).click();
    await page.getByText(/sessão ativa/i).waitFor({ timeout: 15000 });

    // Navegação direta: o Link do Next às vezes não dispara no Playwright a tempo
    await page.goto(`${BASE}/app/gestao`, { waitUntil: 'networkidle' });
    const banner = page.locator('[role="status"]').filter({
      hasText: /impersonando:/i,
    });
    await banner.waitFor({ state: 'visible', timeout: 20000 });
    await banner.getByRole('button', { name: /encerrar sessão/i }).waitFor({
      state: 'visible',
      timeout: 10000,
    });
    const readOnly = page.locator('[data-testid="read-only-notice"]');
    if (await readOnly.count()) {
      await readOnly.first().scrollIntoViewIfNeeded();
    }
    // Hold curto do aviso no topo (sem sobra estática longa)
    await page.waitForTimeout(Math.min(2500, Math.max(1200, remainingMs())));
  }, { allowOverrun: true });

  // FECHO
  await mark('fecho', async () => {
    await titleCard(
      page,
      'Ciclo completo',
      'Entrada → auditoria → prioridades → ação → relatório e alerta',
      1600,
    );
  });

  await context.close();
  await browser.close();

  const files = readdirSync(outDir).filter((f) => f.endsWith('.webm'));
  if (!files.length) throw new Error('Sem vídeo webm');
  const rawOut = path.join(outDir, 'walkthrough-raw.webm');
  copyFileSync(path.join(outDir, files[0]), rawOut);

  writeFileSync(
    path.join(outDir, 'marks.json'),
    JSON.stringify(
      {
        startedAt,
        durationMs: Date.now() - startedAt,
        marks,
        timelineVoice: timeline.voice,
      },
      null,
      2,
    ),
  );

  console.log(
    JSON.stringify(
      {
        rawOut,
        durationMs: Date.now() - startedAt,
        marks: marks.map((m) => ({
          id: m.id,
          start: +(m.startMs / 1000).toFixed(1),
          end: +(m.endMs / 1000).toFixed(1),
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
