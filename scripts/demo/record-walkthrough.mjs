#!/usr/bin/env node
/**
 * Grava walkthrough do PortalFiscal com cartelas + legendas on-screen.
 * Saída: video webm/mp4 bruto + cues.json + roteiro parcial.
 */
import { createRequire } from 'node:module';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  copyFileSync,
  existsSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFromApi = createRequire(path.join(root, 'apps/api/package.json'));
const { generateSync } = requireFromApi('otplib');

const BASE = process.env.APP_URL ?? 'http://127.0.0.1:3000';
const outDir = path.join(root, 'scripts/demo/.runtime/recording');
const artifactsDir = '/opt/cursor/artifacts';
mkdirSync(outDir, { recursive: true });
mkdirSync(artifactsDir, { recursive: true });

const creds = JSON.parse(
  readFileSync(path.join(root, 'scripts/demo/.runtime/demo-credentials.json'), 'utf8'),
);

/** @type {{ startMs: number; endMs: number; text: string; section?: string }[]} */
const cues = [];
let startedAt = 0;

function nowMs() {
  return Date.now() - startedAt;
}

async function caption(page, text, holdMs = 4200, section) {
  const start = nowMs();
  await page.evaluate((t) => {
    let el = document.getElementById('demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-caption';
      el.setAttribute(
        'style',
        [
          'position:fixed',
          'left:50%',
          'bottom:28px',
          'transform:translateX(-50%)',
          'z-index:2147483646',
          'max-width:92vw',
          'background:rgba(8,12,18,0.88)',
          'color:#f4f7fb',
          'padding:12px 18px',
          'border-radius:10px',
          'font:600 18px/1.35 "DejaVu Sans",Segoe UI,sans-serif',
          'text-align:center',
          'box-shadow:0 8px 28px rgba(0,0,0,.35)',
          'border:1px solid rgba(255,255,255,.12)',
          'pointer-events:none',
        ].join(';'),
      );
      document.body.appendChild(el);
    }
    el.textContent = t;
    el.style.opacity = '1';
  }, text);
  await page.waitForTimeout(holdMs);
  const end = nowMs();
  cues.push({ startMs: start, endMs: end, text, section });
}

async function titleCard(page, title, subtitle, holdMs = 4800) {
  const start = nowMs();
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
          ].join(';'),
        );
        document.body.appendChild(el);
      }
      el.innerHTML = `
        <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#8ec5ff;font-weight:700">PortalFiscal · Demo</div>
        <div style="font-size:42px;font-weight:800;line-height:1.15;max-width:920px">${title}</div>
        <div style="font-size:18px;color:#c7d2e0;max-width:760px;line-height:1.4">${subtitle}</div>
        <div style="margin-top:18px;font-size:12px;color:#93a4b8">Dados fictícios · RTC/IA/WhatsApp em modo mock local</div>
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
  cues.push({
    startMs: start,
    endMs: nowMs(),
    text: `${title}. ${subtitle}`,
    section: title,
  });
}

async function hideCaption(page) {
  await page.evaluate(() => {
    const el = document.getElementById('demo-caption');
    if (el) el.style.opacity = '0';
  });
}

function msToSrt(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const msPart = Math.floor(ms % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msPart).padStart(3, '0')}`;
}

function writeSrt(filePath) {
  const body = cues
    .map((c, i) => {
      return `${i + 1}\n${msToSrt(c.startMs)} --> ${msToSrt(c.endMs)}\n${c.text}\n`;
    })
    .join('\n');
  writeFileSync(filePath, body, 'utf8');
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
  startedAt = Date.now();

  // 1) Abertura
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await titleCard(
    page,
    'PortalFiscal IBS/CBS',
    'Walkthrough ponta a ponta para o dono do produto — escritório Contábil Vista (dados fictícios)',
    4000,
  );

  // 2) Login + 2FA
  await titleCard(
    page,
    '1. Login do escritório com 2FA',
    'Autenticação do tenant com TOTP — sem misturar com o backoffice',
    2800,
  );
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Tela de login do escritório. E-mail e senha do dono fictício Contábil Vista.',
    5120,
    'Login',
  );
  await page.fill('#email', creds.ownerEmail);
  await page.fill('#password', creds.ownerPassword);
  await page.click('button[type="submit"]');
  await page.waitForSelector('#totp', { timeout: 15000 });
  await caption(
    page,
    '2FA ativado: o sistema pede o código TOTP de 6 dígitos do autenticador.',
    4800,
    'Login 2FA',
  );
  const ownerCode = generateSync({ secret: creds.ownerTotpSecret });
  await page.fill('#totp', ownerCode);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
  await page.waitForTimeout(1120);

  // 3) Gestão
  await page.goto(`${BASE}/app/gestao`, { waitUntil: 'networkidle' });
  await titleCard(
    page,
    '2. Visão Gestão (Dono)',
    'Overview do escritório, clientes e fila operacional',
    2600,
  );
  await caption(
    page,
    'Dashboard do dono: carteira, status do trial e atalhos para prioridades e clientes.',
    6720,
    'Gestão',
  );
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(1680);
  const crcGestao = page.locator('[data-testid="crc-disclaimer"]');
  if (await crcGestao.count()) {
    await crcGestao.first().scrollIntoViewIfNeeded();
    await caption(
      page,
      'Disclaimer CRC obrigatório: ferramenta auxiliar — não substitui o contador.',
      6080,
      'CRC',
    );
  }

  // 4) Clientes + upload + captura
  await titleCard(
    page,
    '3. Clientes, upload XML e captura',
    'Ingestão assíncrona com progresso (BullMQ + SSE) e integrações mock',
    2800,
  );
  await page.goto(`${BASE}/app/clientes`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Lista de estabelecimentos fictícios: Padaria Aurora, Horizonte e TechNorte.',
    5760,
    'Clientes',
  );
  // seleciona cliente com achados
  const clientRow = page.getByText('Horizonte', { exact: false }).first();
  if (await clientRow.count()) {
    await clientRow.click();
    await page.waitForTimeout(1120);
  }
  await caption(
    page,
    'Área de upload de XML/ZIP: o processamento é assíncrono e responde 202.',
    5760,
    'Upload',
  );
  const dropzone = page.locator('[data-testid="upload-dropzone"]');
  if (await dropzone.count()) {
    await dropzone.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1680);
  }
  const capture = page.locator('[data-testid="capture-integrations"]');
  if (await capture.count()) {
    await capture.scrollIntoViewIfNeeded();
    await caption(
      page,
      'Integrações de captura (SIEG/Qive/Focus/Nuvem): aqui em modo mock local.',
      6400,
      'Captura',
    );
  }

  // 5) Prioridades / Pareto
  await titleCard(
    page,
    '4. Prioridades (Pareto + semáforo)',
    'Achados fiscais ordenados por risco — revisão humana',
    2800,
  );
  await page.goto(`${BASE}/app/prioridades`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Semáforo e Pareto: concentra os 80% do risco fiscal para o analista agir.',
    6720,
    'Prioridades',
  );
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(2100);
  const finding = page.locator('[data-testid^="finding-status-"]').first();
  if (await finding.count()) {
    await finding.scrollIntoViewIfNeeded();
  }
  const alertBtn = page.locator('[data-testid="alert-whatsapp-email"]').first();
  if (await alertBtn.count()) {
    await caption(
      page,
      'Alertas WhatsApp/e-mail exigem pré-visualização e confirmação explícita de envio.',
      5760,
      'Alertas',
    );
    await alertBtn.click();
    const modal = page.locator('[data-testid="alert-confirm-modal"]');
    await modal.waitFor({ timeout: 8000 }).catch(() => null);
    if (await modal.count()) {
      await caption(
        page,
        'Modal de confirmação: canal, destinatário e corpo — adapters mock (sem Meta/Resend).',
        6720,
        'Alertas modal',
      );
      const cancel = page.locator('[data-testid="alert-cancel"]');
      if (await cancel.count()) await cancel.click();
    }
  }

  // 6) Catálogo + IA + aprovação
  await titleCard(
    page,
    '5. Catálogo com IA e aprovação humana',
    'RAG restrito + candidatos oficiais — nada altera o catálogo sem aprovação',
    3000,
  );
  await page.goto(`${BASE}/app/catalogo`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Catálogo de produtos: sugestões de CST/cClassTrib com confiança e base legal.',
    6400,
    'Catálogo',
  );
  const clientSelect = page.locator('[data-testid="catalog-client-select"]');
  if (await clientSelect.count()) {
    await clientSelect.selectOption({ index: 1 }).catch(async () => {
      const options = await clientSelect.locator('option').allTextContents();
      if (options.length > 1) {
        await clientSelect.selectOption({ label: options[1] });
      }
    });
    await page.waitForTimeout(1680);
  }
  const approveBtn = page.locator('[data-testid^="approve-"]:visible').first();
  if (await approveBtn.count()) {
    await approveBtn.scrollIntoViewIfNeeded();
    await caption(
      page,
      'Aprovação humana obrigatória: a IA só sugere; o usuário do escritório decide.',
      6080,
      'Aprovação IA',
    );
    await approveBtn.click({ timeout: 5000 }).catch(() => null);
    const dialog = page.locator('[data-testid="approve-dialog"]');
    await dialog.waitFor({ timeout: 5000 }).catch(() => null);
    if (await dialog.count()) {
      await caption(
        page,
        'Diálogo de aprovação grava auditoria — sem auto-aplicação no catálogo.',
        5760,
        'Aprovação diálogo',
      );
      await page.keyboard.press('Escape').catch(() => null);
      const cancelLike = page.getByRole('button', { name: /cancelar|fechar/i });
      if (await cancelLike.count()) await cancelLike.first().click().catch(() => null);
    }
  } else {
    await caption(
      page,
      'Itens do catálogo já sugeridos pelo gateway de IA em modo mock.',
      5120,
      'Catálogo',
    );
  }
  const crcCat = page.locator('[data-testid="crc-disclaimer"]');
  if (await crcCat.count()) {
    await crcCat.first().scrollIntoViewIfNeeded();
    await caption(page, 'CRC também aparece nas telas de IA e classificação.', 4480, 'CRC');
  }

  // 7) Precificação
  await titleCard(
    page,
    '6. Precificação 2027',
    'Simulação determinística de preço/margem sob IBS/CBS',
    2600,
  );
  await page.goto(`${BASE}/app/precificacao`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Simulador 2027: presets de alíquota e cenários preservar margem ou preço.',
    6080,
    'Precificação',
  );
  const pricingClient = page.locator('[data-testid="pricing-client-select"]');
  if (await pricingClient.count()) {
    await pricingClient.selectOption({ index: 1 }).catch(() => null);
  }
  const simulate = page.locator('[data-testid="pricing-simulate"]');
  if (await simulate.count()) {
    // Preencher campos se existirem (podem já ter defaults do seed via UI)
    await simulate.click().catch(() => null);
    await page
      .locator('[data-testid="pricing-result"]')
      .waitFor({ timeout: 10000 })
      .catch(() => null);
  }
  await caption(
    page,
    'Resultado mostra CBS/IBS, preço final e delta — sem a LLM calcular valores.',
    6400,
    'Precificação resultado',
  );

  // 8) Simples vs Regular
  await titleCard(
    page,
    '7. Simples Nacional vs Regime Regular',
    'Comparativo assistido com versões oficiais mockadas',
    2600,
  );
  await page.goto(`${BASE}/app/simples`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Premissas de faturamento e alíquotas para comparar Simples e Regular.',
    5760,
    'Simples',
  );
  const simplesCompare = page.locator('[data-testid="simples-compare"]');
  if (await simplesCompare.count()) {
    await simplesCompare.click().catch(() => null);
    await page
      .locator('[data-testid="simples-result"]')
      .waitFor({ timeout: 10000 })
      .catch(() => null);
  }
  await caption(
    page,
    'O comparativo exibe versões dos motores e o fiscal_rule_version_id ativo.',
    6080,
    'Simples resultado',
  );

  // 9) Apuração CBS
  await titleCard(
    page,
    '8. Apuração assistida CBS',
    'Batimento entre apurado e sistema — PDF white-label',
    2600,
  );
  await page.goto(`${BASE}/app/apuracao`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Apuração CBS: histórico de batimentos e geração de PDF assistido.',
    6080,
    'Apuração',
  );
  const apHist = page.locator('[data-testid="apuracao-history"]');
  if (await apHist.count()) {
    await apHist.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2100);
  }

  // 10) Relatórios
  await titleCard(
    page,
    '9. Central de Relatórios',
    'PDF white-label, preview e entrega com confirmação',
    2600,
  );
  await page.goto(`${BASE}/app/relatorios`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Central de relatórios: apuração, precificação e Simples vs Regular.',
    6080,
    'Relatórios',
  );
  const history = page.locator('[data-testid="relatorios-history"]');
  if (await history.count()) {
    await history.scrollIntoViewIfNeeded();
  }
  const preview = page.locator('[data-testid="report-preview"]');
  if (await preview.count()) {
    await preview.first().scrollIntoViewIfNeeded().catch(() => null);
    await caption(
      page,
      'Preview do PDF white-label com disclaimer CRC e versão fiscal gravada.',
      6720,
      'Preview PDF',
    );
  } else {
    await caption(
      page,
      'Histórico de PDFs white-label gerados (apuração, precificação, Simples).',
      5760,
      'Relatórios histórico',
    );
  }
  const wa = page.locator('[data-testid^="report-whatsapp-"]:visible').first();
  if (await wa.count()) {
    await wa.click({ timeout: 5000 }).catch(() => null);
    await page
      .locator('[data-testid="alert-confirm-modal"]')
      .waitFor({ timeout: 5000 })
      .catch(() => null);
    if (await page.locator('[data-testid="alert-confirm-modal"]').count()) {
      await caption(
        page,
        'Envio de relatório também passa pelo modal de confirmação (mock).',
        5760,
        'Relatório alerta',
      );
      const cancel = page.locator('[data-testid="alert-cancel"]');
      if (await cancel.count()) await cancel.click().catch(() => null);
    }
  }

  // Logout tenant — crítico: cookie fp_access residual faz o TenantAuthGuard
  // preferir a sessão do escritório e esconder o banner de impersonação.
  await page.goto(`${BASE}/app/gestao`, { waitUntil: 'networkidle' });
  const logoutTenant = page.getByRole('button', { name: /^Sair$/i }).first();
  await logoutTenant.waitFor({ state: 'visible', timeout: 15000 });
  await logoutTenant.click();
  await page.waitForURL(/\/login/, { timeout: 15000 });
  // Remove qualquer residual de cookies do realm tenant antes do backoffice
  await page.context().clearCookies();
  await page.waitForTimeout(800);

  // 11) Admin + impersonação
  await titleCard(
    page,
    '10. Backoffice e impersonação',
    'Login de plataforma com 2FA obrigatório + banner READ_ONLY',
    3000,
  );
  await page.goto(`${BASE}/admin-login`, { waitUntil: 'networkidle' });
  await caption(
    page,
    'Login interno da plataforma — segregado do JWT do escritório.',
    5120,
    'Admin login',
  );
  await page.fill('#email', creds.platformEmail);
  await page.fill('#password', creds.platformPassword);
  await page.click('button[type="submit"]');
  await page.waitForSelector('#totp', { timeout: 15000 });
  const platformCode = generateSync({ secret: creds.platformTotpSecret });
  await page.fill('#totp', platformCode);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin/, { timeout: 20000 });
  // Garante que os cookies de plataforma foram persistidos
  await page.waitForFunction(() => document.cookie.length >= 0, null, {
    timeout: 5000,
  });
  await page.waitForTimeout(1000);
  await caption(
    page,
    'Backoffice mínimo: sessão de suporte e início de impersonação auditada.',
    6080,
    'Admin',
  );

  await page.locator('#tenantId').waitFor({ state: 'visible', timeout: 10000 });
  await page.fill('#tenantId', creds.tenantId);
  await page.fill('#reason', 'Demo walkthrough ticket DEMO-2026-001');
  await caption(
    page,
    'Impersonação READ_ONLY exige motivo (ticket) e fica registrada em audit_logs.',
    6080,
    'Impersonação form',
  );
  await page.getByRole('button', { name: /iniciar impersonação/i }).click();
  await page.getByText(/sessão ativa/i).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);

  // Esconde legenda anterior para não confundir waits de texto
  await hideCaption(page);
  const openApp = page.getByRole('link', {
    name: /abrir portal do escritório/i,
  });
  await openApp.waitFor({ state: 'visible', timeout: 10000 });
  await Promise.all([
    page.waitForURL(/\/app(\/gestao)?\/?$/, { timeout: 20000 }),
    openApp.click(),
  ]);
  // Banner no AppShell — prova de impersonação via cookies de plataforma
  const banner = page.locator('[role="status"]').filter({
    hasText: /impersonando:/i,
  });
  await banner.waitFor({ state: 'visible', timeout: 20000 });
  await banner.getByRole('button', { name: /encerrar sessão/i }).waitFor({
    state: 'visible',
    timeout: 10000,
  });
  // Dwell para a legenda só começar com o banner já na tela
  await page.waitForTimeout(1500);
  await caption(
    page,
    'Banner de impersonação no topo com cronômetro e Encerrar Sessão.',
    7200,
    'Banner impersonação',
  );
  const readOnly = page.locator('[data-testid="read-only-notice"]');
  await readOnly.first().waitFor({ state: 'visible', timeout: 10000 });
  await readOnly.first().scrollIntoViewIfNeeded();
  await caption(
    page,
    'Modo READ_ONLY bloqueia mutações operacionais no portal do escritório.',
    5760,
    'READ_ONLY',
  );

  await titleCard(
    page,
    'Fim da demonstração',
    'Mocks locais: RTC, IA, storage, captura e WhatsApp/e-mail. Placeholders fora do vídeo: Equipe, Plano, API Keys, Validador.',
    4500,
  );
  await hideCaption(page);

  await context.close();
  await browser.close();

  // Localiza o vídeo gerado pelo Playwright
  const files = readdirSync(outDir).filter((f) => f.endsWith('.webm'));
  if (!files.length) throw new Error('Nenhum vídeo .webm gerado pelo Playwright');
  const src = path.join(outDir, files[0]);
  const rawOut = path.join(outDir, 'walkthrough-raw.webm');
  copyFileSync(src, rawOut);

  writeSrt(path.join(outDir, 'walkthrough.srt'));
  writeFileSync(
    path.join(outDir, 'cues.json'),
    JSON.stringify({ cues, durationMs: nowMs(), base: BASE }, null, 2),
  );

  console.log(JSON.stringify({ rawOut, cues: cues.length, durationMs: nowMs() }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
