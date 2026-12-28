#!/usr/bin/env node
/**
 * Seed fictício para demo walkthrough do PortalFiscal / FiscoPulse.
 * Não contém dados reais. Credenciais apenas para ambiente local de demo.
 */
import { createRequire } from 'node:module';
import { createCipheriv, randomBytes } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFromDb = createRequire(
  path.join(root, 'packages/database/package.json'),
);
const requireFromApi = createRequire(
  path.join(root, 'apps/api/package.json'),
);
const { PrismaClient } = requireFromDb('@prisma/client');
const argon2 = requireFromApi('argon2');
const { generateSecret } = requireFromApi('otplib');

function encryptSecret(plaintext) {
  const key = Buffer.from(process.env.ENCRYPTION_MASTER_KEY, 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    iv.toString('base64'),
    authTag.toString('base64'),
    ciphertext.toString('base64'),
  ].join(':');
}

const outDir = path.join(root, 'scripts/demo/.runtime');
mkdirSync(outDir, { recursive: true });

const API = process.env.API_URL ?? 'http://127.0.0.1:3001';
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
if (!migrationUrl) {
  console.error('DATABASE_MIGRATION_URL obrigatório');
  process.exit(1);
}

const DEMO = {
  ownerEmail: 'dono.demo@contabilvista.local',
  ownerPassword: 'DemoSenhaForte10!',
  ownerName: 'Augusto Demo',
  officeName: 'Contábil Vista IBS/CBS',
  officeCnpj: '11222333000181',
  analystEmail: 'analista.demo@contabilvista.local',
  analystPassword: 'DemoSenhaForte10!',
  platformEmail: 'suporte.demo@fiscospulse.internal',
  platformPassword: 'DemoSenhaForte10!',
  platformName: 'Suporte Demo',
};

function buildXml(input) {
  const marker = input.scenario ? `<!--scenario:${input.scenario}-->` : '';
  return `${marker}
<nfeSimulado>
  <accessKey44>${input.accessKey44}</accessKey44>
  <crt>3</crt>
  <issuerCnpj>${input.issuerCnpj ?? '11222333000181'}</issuerCnpj>
  <totalAmountBrl>${input.total ?? '1000.00'}</totalAmountBrl>
  <declaredCbsBrl>${input.cbs ?? '9.00'}</declaredCbsBrl>
  <declaredIbsBrl>${input.ibs ?? '1.00'}</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>${input.xProd ?? 'Produto Demo'}</xProd>
    <ncm>${input.ncm ?? '22030000'}</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>${input.total ?? '1000.00'}</unitValueBrl>
    <totalValueBrl>${input.total ?? '1000.00'}</totalValueBrl>
    <cst>${input.cst ?? '000'}</cst>
    <cClassTrib>${input.cClassTrib ?? '000001'}</cClassTrib>
    <declaredCbsBrl>${input.cbs ?? '9.00'}</declaredCbsBrl>
    <declaredIbsBrl>${input.ibs ?? '1.00'}</declaredIbsBrl>
    <hasIbscbsGroup>${input.hasIbscbs === false ? 'false' : 'true'}</hasIbscbsGroup>
  </item>
</nfeSimulado>`;
}

function accessKey(seq) {
  // 44 dígitos fictícios
  const base = `3526011122233300018155001000000${String(seq).padStart(3, '0')}1100000001`;
  return base.slice(0, 44);
}

function parseSetCookie(res) {
  const raw = res.headers.getSetCookie?.() ?? [];
  const cookies = {};
  for (const line of raw) {
    const pair = line.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) cookies[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return cookies;
}

function cookieHeader(cookies) {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function api(pathname, { method = 'GET', body, cookies, formData } = {}) {
  const headers = {};
  if (cookies) headers.Cookie = cookieHeader(cookies);
  let payload = undefined;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${pathname}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { res, json, cookies: parseSetCookie(res) };
}

async function waitForBatch(cookies, batchId, timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { res, json } = await api(`/api/batches/${batchId}`, { cookies });
    if (
      res.ok &&
      ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'].includes(json.status)
    ) {
      return json;
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error(`Timeout no lote ${batchId}`);
}

async function main() {
  const admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
  await admin.$connect();

  // Limpa demo anterior (idempotente)
  const existingTenant = await admin.tenant.findFirst({
    where: { cnpj: DEMO.officeCnpj },
  });
  if (existingTenant) {
    const tid = existingTenant.id;
    await admin.notificationMessage.deleteMany({ where: { tenantId: tid } });
    await admin.report.deleteMany({ where: { tenantId: tid } });
    await admin.reconciliationRun.deleteMany({ where: { tenantId: tid } });
    await admin.pricingSimulation.deleteMany({ where: { tenantId: tid } });
    await admin.simplesSimulation.deleteMany({ where: { tenantId: tid } });
    await admin.aiUsageLog.deleteMany({ where: { tenantId: tid } });
    await admin.fiscalFinding.deleteMany({ where: { tenantId: tid } });
    await admin.invoiceItem.deleteMany({ where: { tenantId: tid } });
    await admin.invoice.deleteMany({ where: { tenantId: tid } });
    await admin.xmlBatch.deleteMany({ where: { tenantId: tid } });
    await admin.clientProductCatalog.deleteMany({ where: { tenantId: tid } });
    await admin.captureJob.deleteMany({ where: { tenantId: tid } });
    await admin.integrationCredential.deleteMany({ where: { tenantId: tid } });
    await admin.supportImpersonation.deleteMany({ where: { tenantId: tid } });
    await admin.auditLog.deleteMany({ where: { tenantId: tid } });
    await admin.clientAssignment.deleteMany({ where: { tenantId: tid } });
    await admin.client.deleteMany({ where: { tenantId: tid } });
    await admin.tenantUser.deleteMany({ where: { tenantId: tid } });
    await admin.subscription.deleteMany({ where: { tenantId: tid } });
    await admin.tenant.delete({ where: { id: tid } });
  }
  await admin.platformUser.deleteMany({
    where: { email: DEMO.platformEmail },
  });

  // Health check API
  for (let i = 0; i < 60; i++) {
    try {
      const h = await fetch(`${API}/api/health`);
      if (h.ok) break;
    } catch {
      /* retry */
    }
    if (i === 59) throw new Error('API não respondeu em /api/health');
    await new Promise((r) => setTimeout(r, 1000));
  }

  // Aguarda sync de catálogo fiscal (boot)
  for (let i = 0; i < 30; i++) {
    const active = await admin.fiscalRuleVersion.findFirst({
      where: { isActive: true },
    });
    if (active) break;
    if (i === 29) {
      console.warn('Nenhuma fiscal_rule_version ativa ainda — seguindo mesmo assim');
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  // Platform user com TOTP (2FA obrigatório)
  let totpSecret = generateSecret();
  let totpSecretEnc = encryptSecret(totpSecret);

  const passwordHash = await argon2.hash(DEMO.platformPassword, {
    type: argon2.argon2id,
  });
  const platformUser = await admin.platformUser.create({
    data: {
      email: DEMO.platformEmail,
      name: DEMO.platformName,
      passwordHash,
      role: 'PLATFORM_SUPPORT',
      totpSecretEnc,
      totpEnabled: true,
    },
  });

  // Registro do escritório
  const register = await api('/api/auth/register', {
    method: 'POST',
    body: {
      email: DEMO.ownerEmail,
      password: DEMO.ownerPassword,
      ownerName: DEMO.ownerName,
      officeName: DEMO.officeName,
      cnpj: DEMO.officeCnpj,
      crcNumber: 'CRC-SP 1SP123456/O-7',
    },
  });
  if (!register.res.ok) {
    console.error(register.json);
    throw new Error(`Falha no register: ${register.res.status}`);
  }
  let cookies = register.cookies;
  const tenantId = register.json.tenant.id;
  const tenantSlug = register.json.tenant.slug;

  // 2FA do dono é habilitado só no final — mantém cookies do register válidos no seed
  const ownerTotp = generateSecret();
  const ownerTotpEnc = encryptSecret(ownerTotp);

  // Convite analista
  const invite = await api('/api/tenants/users/invite', {
    method: 'POST',
    cookies,
    body: {
      email: DEMO.analystEmail,
      name: 'Ana Analista',
      role: 'FISCAL_ANALYST',
    },
  });
  if (invite.res.ok && invite.json.inviteToken) {
    await api('/api/auth/invites/accept', {
      method: 'POST',
      body: {
        token: invite.json.inviteToken,
        password: DEMO.analystPassword,
      },
    });
  }

  // Clientes
  const clients = [];
  const clientDefs = [
    {
      cnpj: '33445566000177',
      razaoSocial: 'Padaria Aurora Ltda',
      nomeFantasia: 'Padaria Aurora',
      taxRegime: 'SIMPLES_NACIONAL',
      uf: 'SP',
      contactName: 'Maria Aurora',
      contactEmail: 'maria@padariaaurora.local',
      contactWhatsapp: '5511999990001',
    },
    {
      cnpj: '44556677000188',
      razaoSocial: 'Distribuidora Horizonte Alimentos SA',
      nomeFantasia: 'Horizonte Alimentos',
      taxRegime: 'LUCRO_PRESUMIDO',
      uf: 'RJ',
      contactName: 'Carlos Horizonte',
      contactEmail: 'carlos@horizonte.local',
      contactWhatsapp: '5521988880002',
    },
    {
      cnpj: '55667788000199',
      razaoSocial: 'TechNorte Soluções Digitais ME',
      nomeFantasia: 'TechNorte',
      taxRegime: 'LUCRO_REAL',
      uf: 'MG',
      contactName: 'Lia Norte',
      contactEmail: 'lia@technorte.local',
      contactWhatsapp: '5531977770003',
    },
  ];

  for (const def of clientDefs) {
    const created = await api('/api/clients', {
      method: 'POST',
      cookies,
      body: def,
    });
    if (!created.res.ok) {
      console.error('client fail', created.json);
      throw new Error('Falha ao criar cliente');
    }
    clients.push(created.json);
  }

  // Opt-in WhatsApp via update direto
  for (const c of clients) {
    await admin.client.update({
      where: { id: c.id },
      data: { whatsappOptInAt: new Date() },
    });
  }

  // Atribui carteira do analista ao 1º cliente
  const analyst = await admin.tenantUser.findFirst({
    where: { tenantId, email: DEMO.analystEmail },
  });
  if (analyst) {
    await api(`/api/clients/${clients[0].id}/assignments`, {
      method: 'POST',
      cookies,
      body: { userId: analyst.id },
    });
  }

  // Upload de XMLs (vários cenários mock) no 2º cliente (mais volume)
  const target = clients[1];
  const xmls = [
    {
      name: 'nfe-ok.xml',
      content: buildXml({
        accessKey44: accessKey(1),
        scenario: 1,
        xProd: 'Cerveja Pilsen Lata 350ml',
        ncm: '22030000',
        total: '2500.00',
        cbs: '22.50',
        ibs: '2.50',
        issuerCnpj: target.cnpj,
      }),
    },
    {
      name: 'nfe-divergencia.xml',
      content: buildXml({
        accessKey44: accessKey(2),
        scenario: 2,
        xProd: 'Suco de Uva Integral 1L',
        ncm: '20096100',
        total: '4800.00',
        cbs: '10.00',
        ibs: '1.00',
        issuerCnpj: target.cnpj,
      }),
    },
    {
      name: 'nfe-sem-grupo.xml',
      content: buildXml({
        accessKey44: accessKey(3),
        scenario: 3,
        xProd: 'Farinha de Trigo Especial 5kg',
        ncm: '11010010',
        total: '1200.00',
        cbs: '0.00',
        ibs: '0.00',
        hasIbscbs: false,
        issuerCnpj: target.cnpj,
      }),
    },
    {
      name: 'nfe-cst-divergente.xml',
      content: buildXml({
        accessKey44: accessKey(4),
        scenario: 4,
        xProd: 'Queijo Minas Frescal 500g',
        ncm: '04061010',
        cst: '020',
        cClassTrib: '000001',
        total: '900.00',
        cbs: '8.10',
        ibs: '0.90',
        issuerCnpj: target.cnpj,
      }),
    },
  ];

  const AdmZip = requireFromApi('adm-zip');
  const zip = new AdmZip();
  for (const file of xmls) {
    zip.addFile(file.name, Buffer.from(file.content, 'utf8'));
  }
  const zipBuffer = zip.toBuffer();

  const form = new FormData();
  form.append('clientId', target.id);
  form.append('competence', '2026-11');
  form.append(
    'file',
    new File([zipBuffer], 'lote-demo-nov2026.zip', {
      type: 'application/zip',
    }),
  );

  const upload = await api('/api/batches/upload', {
    method: 'POST',
    cookies,
    formData: form,
  });
  if (![200, 201, 202].includes(upload.res.status)) {
    console.error(upload.json);
    throw new Error(`Upload falhou: ${upload.res.status}`);
  }
  const batchId = upload.json.batchId ?? upload.json.id;
  console.log('Lote enfileirado:', batchId);
  const batch = await waitForBatch(cookies, batchId);
  console.log('Lote finalizado:', batch.status, batch);

  // Catálogo + classificação IA (mock) no 1º cliente
  const classify = await api('/api/ai/classify/cclasstrib', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients[0].id,
      ncm: '22030000',
      cfop: '5102',
      xProd: 'Cerveja artesanal demo',
      competence: '2026-11',
    },
  });
  console.log('Classificação IA:', classify.res.status, classify.json?.status);

  // Precificação 2027
  const pricing = await api('/api/pricing/simulate', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients[1].id,
      competence: '2026-11',
      title: 'Kit Degustação Horizonte',
      scenario: 'PRESERVE_MARGIN',
      rateProfile: 'STANDARD',
      items: [
        {
          codigoProduto: 'KIT-001',
          descricao: 'Kit Degustação Horizonte',
          ncm: '22030000',
          cfop: '5102',
          pAtual: '49.90',
          tPc: '9.25',
          tIcms: '18',
          cCompraBruto: '28.00',
          credAtualPct: '60',
          mAlvo: '25',
        },
      ],
    },
  });
  console.log('Precificação:', pricing.res.status);
  const pricingSimulationId = pricing.json?.id ?? pricing.json?.simulation?.id;

  // Simples vs Regular
  const simples = await api('/api/simples/compare', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients[0].id,
      referenceYear: 2027,
      premises: {
        faturamentoBrl: '180000.00',
        comprasComCreditoBrl: '45000.00',
        outrosCustosBrl: '12000.00',
        aliquotaEfetivaDas: '6.5',
        pCbsSn: '0.9',
        pIbsSn: '0.1',
        percentualClientesB2b: '40',
      },
    },
  });
  console.log('Simples compare:', simples.res.status);
  const simplesSimulationId = simples.json?.id ?? simples.json?.simulation?.id;

  // Apuração CBS
  const ni = clients[1].cnpj.slice(0, 8);
  const cbs = await api('/api/reconciliations/cbs', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients[1].id,
      competence: '2026-11',
      payload: {
        ni,
        pa: '11/2026',
        debitos: [
          { chave: accessKey(10), cbs: { apurado: '22.50' } },
          { chave: accessKey(11), cbs: { apurado: '15.00' } },
        ],
      },
    },
  });
  console.log('Apuração CBS:', cbs.res.status);
  const reconciliationId = cbs.json?.id;

  // Relatório white-label (PDF)
  let reportId = null;
  if (reconciliationId) {
    const report = await api('/api/reports/generate', {
      method: 'POST',
      cookies,
      body: {
        clientId: clients[1].id,
        competence: '2026-11',
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Apuração assistida demo Nov/2026',
        reconciliationId,
        includeAiSummary: true,
      },
    });
    console.log('Relatório:', report.res.status, report.json?.id ?? report.json);
    reportId = report.json?.id ?? null;
  }

  if (pricingSimulationId) {
    const reportPricing = await api('/api/reports/generate', {
      method: 'POST',
      cookies,
      body: {
        clientId: clients[1].id,
        competence: '2026-11',
        type: 'PRECIFICACAO_2027_PDF',
        pricingSimulationId,
      },
    });
    console.log('Relatório precificação:', reportPricing.res.status);
  }

  if (simplesSimulationId) {
    const reportSimples = await api('/api/reports/generate', {
      method: 'POST',
      cookies,
      body: {
        clientId: clients[0].id,
        competence: '2026-11',
        type: 'SIMPLES_VS_REGULAR_PDF',
        simplesSimulationId,
      },
    });
    console.log('Relatório Simples:', reportSimples.res.status);
  }

  // Integração mock de captura
  const integ = await api('/api/integrations', {
    method: 'POST',
    cookies,
    body: {
      provider: 'SIEG',
      clientId: clients[1].id,
      label: 'Captura SIEG Demo',
      credentials: {
        apiKey: 'demo-sieg-key-not-real',
        cnpj: clients[1].cnpj,
      },
    },
  });
  console.log('Integração:', integ.res.status);

  if (integ.res.ok) {
    const sync = await api(`/api/integrations/${integ.json.id}/sync`, {
      method: 'POST',
      cookies,
    });
    console.log('Sync integração:', sync.res.status);
  }

  // Habilita 2FA do dono (fluxo TOTP no vídeo)
  await admin.tenantUser.updateMany({
    where: { tenantId, email: DEMO.ownerEmail },
    data: { totpEnabled: true, totpSecretEnc: ownerTotpEnc },
  });

  const meta = {
    ...DEMO,
    tenantId,
    tenantSlug,
    ownerTotpSecret: ownerTotp,
    platformTotpSecret: totpSecret,
    platformUserId: platformUser.id,
    clients: clients.map((c) => ({
      id: c.id,
      cnpj: c.cnpj,
      razaoSocial: c.razaoSocial,
    })),
    batchId,
    reportId,
    generatedAt: new Date().toISOString(),
    note: 'Credenciais fictícias apenas para demo local — não usar em produção.',
  };

  writeFileSync(
    path.join(outDir, 'demo-credentials.json'),
    JSON.stringify(meta, null, 2),
  );
  // Arquivo legível sem segredos de TOTP para o roteiro
  writeFileSync(
    path.join(outDir, 'demo-summary.json'),
    JSON.stringify(
      {
        officeName: DEMO.officeName,
        ownerEmail: DEMO.ownerEmail,
        platformEmail: DEMO.platformEmail,
        tenantId,
        tenantSlug,
        clients: meta.clients,
        batchId,
        mocks: [
          'RTC_ENGINE_MODE=mock',
          'AI_GATEWAY_MODE=mock',
          'STORAGE_MODE=local',
          'CAPTURE_ADAPTER_MODE=mock',
          'NOTIFICATION_ADAPTER_MODE=mock',
        ],
      },
      null,
      2,
    ),
  );

  console.log('Seed OK → scripts/demo/.runtime/demo-credentials.json');
  await admin.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
