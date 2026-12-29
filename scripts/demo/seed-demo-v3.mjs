#!/usr/bin/env node
/**
 * Seed v3 — carteira com RED / AMBER / GREEN e XMLs fictícios realistas.
 * CBS 2026 mock = 0,9% · IBS 2026 mock = 0,1%.
 */
import { createRequire } from 'node:module';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFromDb = createRequire(path.join(root, 'packages/database/package.json'));
const requireFromApi = createRequire(path.join(root, 'apps/api/package.json'));
const { PrismaClient } = requireFromDb('@prisma/client');
const argon2 = requireFromApi('argon2');
const { generateSecret } = requireFromApi('otplib');
const AdmZip = requireFromApi('adm-zip');

const API = process.env.API_URL ?? 'http://127.0.0.1:3001';
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
if (!migrationUrl) {
  console.error('DATABASE_MIGRATION_URL obrigatório');
  process.exit(1);
}

const outDir = path.join(root, 'scripts/demo/.runtime');
const xmlDir = path.join(outDir, 'xmls-v3');
mkdirSync(xmlDir, { recursive: true });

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
  // Alinha com o mês “atual” da demo (UI de Gestão filtra pela competência aberta)
  competence: '2026-12',
};

const CBS = 0.009;
const IBS = 0.001;

function encryptSecret(plaintext) {
  const key = Buffer.from(process.env.ENCRYPTION_MASTER_KEY, 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return [
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    ciphertext.toString('base64'),
  ].join(':');
}

function money(n) {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function accessKey(issuerCnpj, seq) {
  // 44 dígitos fictícios (UF+AAMM+CNPJ+mod+serie+num+forma+cod+dv simplificado)
  const uf = '35';
  const aamm = '2611';
  const mod = '55';
  const serie = '001';
  const num = String(seq).padStart(9, '0');
  const forma = '1';
  const cod = String(10000000 + seq).padStart(8, '0');
  const body = `${uf}${aamm}${issuerCnpj}${mod}${serie}${num}${forma}${cod}`;
  const dv = String(
    body.split('').reduce((a, d) => a + Number(d), 0) % 10,
  );
  return (body + dv).slice(0, 44);
}

function buildXml({
  scenario,
  accessKey44,
  issuerCnpj,
  xProd,
  ncm,
  cfop = '5102',
  cst = '000',
  cClassTrib = '000001',
  total,
  cbs,
  ibs,
  hasIbscbs = true,
  crt = '3',
}) {
  const marker = scenario ? `<!--scenario:${scenario}-->` : '';
  return `${marker}
<nfeSimulado>
  <accessKey44>${accessKey44}</accessKey44>
  <crt>${crt}</crt>
  <issuerCnpj>${issuerCnpj}</issuerCnpj>
  <totalAmountBrl>${money(total)}</totalAmountBrl>
  <declaredCbsBrl>${money(cbs)}</declaredCbsBrl>
  <declaredIbsBrl>${money(ibs)}</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>${xProd}</xProd>
    <ncm>${ncm}</ncm>
    <cfop>${cfop}</cfop>
    <quantity>1</quantity>
    <unitValueBrl>${money(total)}</unitValueBrl>
    <totalValueBrl>${money(total)}</totalValueBrl>
    <cst>${cst}</cst>
    <cClassTrib>${cClassTrib}</cClassTrib>
    <declaredCbsBrl>${money(cbs)}</declaredCbsBrl>
    <declaredIbsBrl>${money(ibs)}</declaredIbsBrl>
    <hasIbscbsGroup>${hasIbscbs ? 'true' : 'false'}</hasIbscbsGroup>
  </item>
</nfeSimulado>`;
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
  let payload;
  if (formData) payload = formData;
  else if (body !== undefined) {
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

async function waitForBatch(cookies, batchId, timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { res, json } = await api(`/api/batches/${batchId}`, { cookies });
    if (
      res.ok &&
      ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'].includes(json.status)
    ) {
      return json;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timeout lote ${batchId}`);
}

async function uploadZip(cookies, clientId, competence, files) {
  const zip = new AdmZip();
  for (const f of files) {
    zip.addFile(f.name, Buffer.from(f.content, 'utf8'));
  }
  const buf = zip.toBuffer();
  const form = new FormData();
  form.append('clientId', clientId);
  form.append('competence', competence);
  form.append(
    'file',
    new File([buf], `lote-${clientId.slice(0, 8)}.zip`, {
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
  const batch = await waitForBatch(cookies, batchId);
  return { batchId, batch, zipBuffer: buf };
}

async function main() {
  const admin = new PrismaClient({ datasources: { db: { url: migrationUrl } } });
  await admin.$connect();

  const existing = await admin.tenant.findFirst({
    where: { cnpj: DEMO.officeCnpj },
  });
  if (existing) {
    const tid = existing.id;
    for (const model of [
      'notificationMessage',
      'report',
      'reconciliationRun',
      'pricingSimulation',
      'simplesSimulation',
      'aiUsageLog',
      'fiscalFinding',
      'invoiceItem',
      'invoice',
      'xmlBatch',
      'clientProductCatalog',
      'captureJob',
      'integrationCredential',
      'supportImpersonation',
      'auditLog',
      'clientAssignment',
      'client',
      'tenantUser',
      'subscription',
    ]) {
      await admin[model].deleteMany({ where: { tenantId: tid } });
    }
    await admin.tenant.delete({ where: { id: tid } });
  }
  await admin.platformUser.deleteMany({ where: { email: DEMO.platformEmail } });

  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${API}/api/health`)).ok) break;
    } catch {
      /* retry */
    }
    if (i === 59) throw new Error('API offline');
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (let i = 0; i < 30; i++) {
    const active = await admin.fiscalRuleVersion.findFirst({
      where: { isActive: true },
    });
    if (active) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  const platformTotp = generateSecret();
  const passwordHash = await argon2.hash(DEMO.platformPassword, {
    type: argon2.argon2id,
  });
  const platformUser = await admin.platformUser.create({
    data: {
      email: DEMO.platformEmail,
      name: DEMO.platformName,
      passwordHash,
      role: 'PLATFORM_SUPPORT',
      totpSecretEnc: encryptSecret(platformTotp),
      totpEnabled: true,
    },
  });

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
    throw new Error('register falhou');
  }
  let cookies = register.cookies;
  const tenantId = register.json.tenant.id;
  const tenantSlug = register.json.tenant.slug;
  const ownerTotp = generateSecret();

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

  // --- Clientes ---
  const clientDefs = [
    {
      key: 'padaria',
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
      key: 'horizonte',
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
      key: 'technorte',
      cnpj: '55667788000199',
      razaoSocial: 'TechNorte Soluções Digitais ME',
      nomeFantasia: 'TechNorte',
      taxRegime: 'SIMPLES_NACIONAL',
      uf: 'MG',
      contactName: 'Lia Norte',
      contactEmail: 'lia@technorte.local',
      contactWhatsapp: '5531977770003',
    },
  ];

  const clients = {};
  for (const def of clientDefs) {
    const { key, ...body } = def;
    const created = await api('/api/clients', {
      method: 'POST',
      cookies,
      body,
    });
    if (!created.res.ok) {
      console.error(created.json);
      throw new Error(`cliente ${key}`);
    }
    clients[key] = created.json;
    await admin.client.update({
      where: { id: created.json.id },
      data: { whatsappOptInAt: new Date() },
    });
  }

  const analyst = await admin.tenantUser.findFirst({
    where: { tenantId, email: DEMO.analystEmail },
  });
  if (analyst) {
    await api(`/api/clients/${clients.padaria.id}/assignments`, {
      method: 'POST',
      cookies,
      body: { userId: analyst.id },
    });
  }

  // --- XMLs AMBER (Padaria): NCM sem mapeamento ---
  const amberXmls = [
    {
      name: 'nfe-padaria-ncm-sem-mapa.xml',
      content: buildXml({
        scenario: 5,
        accessKey44: accessKey(clients.padaria.cnpj, 101),
        issuerCnpj: clients.padaria.cnpj,
        xProd: 'Farinha especial importada lote demo',
        ncm: '99999999',
        total: 3200,
        cbs: 0,
        ibs: 0,
        crt: '1',
      }),
    },
    {
      name: 'nfe-padaria-ok-simples.xml',
      content: buildXml({
        scenario: 7,
        accessKey44: accessKey(clients.padaria.cnpj, 102),
        issuerCnpj: clients.padaria.cnpj,
        xProd: 'Pao frances kg',
        ncm: '19059090',
        total: 890,
        cbs: 0,
        ibs: 0,
        hasIbscbs: false,
        crt: '1',
      }),
    },
  ];
  const amberUp = await uploadZip(
    cookies,
    clients.padaria.id,
    DEMO.competence,
    amberXmls,
  );
  console.log('Padaria (AMBER) lote', amberUp.batch.status);

  // --- XMLs GREEN (TechNorte Simples sem IBSCBS) ---
  const greenXmls = [
    {
      name: 'nfe-technorte-servico.xml',
      content: buildXml({
        scenario: 7,
        accessKey44: accessKey(clients.technorte.cnpj, 201),
        issuerCnpj: clients.technorte.cnpj,
        xProd: 'Licenca software gestao fiscal',
        ncm: '85234990',
        total: 4500,
        cbs: 0,
        ibs: 0,
        hasIbscbs: false,
        crt: '1',
      }),
    },
    {
      name: 'nfe-technorte-suporte.xml',
      content: buildXml({
        scenario: 7,
        accessKey44: accessKey(clients.technorte.cnpj, 202),
        issuerCnpj: clients.technorte.cnpj,
        xProd: 'Suporte tecnico mensal',
        ncm: '85234990',
        total: 1200,
        cbs: 0,
        ibs: 0,
        hasIbscbs: false,
        crt: '1',
      }),
    },
  ];
  const greenUp = await uploadZip(
    cookies,
    clients.technorte.id,
    DEMO.competence,
    greenXmls,
  );
  console.log('TechNorte (GREEN) lote', greenUp.batch.status);

  // --- ZIP LIVE para Horizonte (RED): gravado em disco para o Playwright ---
  // Totais altos → CBS calc 0,9% gera risco material (HIGH → semáforo RED)
  const liveFiles = [];
  const products = [
    { xProd: 'Cerveja Pilsen Lata 350ml CX 12', ncm: '22030000', total: 48000 },
    { xProd: 'Suco de Uva Integral 1L CX 6', ncm: '20096100', total: 36000 },
    { xProd: 'Queijo Minas Frescal 500g', ncm: '04061010', total: 22000 },
    { xProd: 'Azeite Extra Virgem 500ml', ncm: '15091000', total: 18500 },
    { xProd: 'Cafe Torrado Moido 500g', ncm: '09012100', total: 15200 },
    { xProd: 'Leite UHT Integral CX', ncm: '04012010', total: 9800 },
    { xProd: 'Acucar Cristal 1kg', ncm: '17019900', total: 7600 },
    { xProd: 'Arroz Tipo 1 5kg', ncm: '10063021', total: 6400 },
    { xProd: 'Feijao Carioca 1kg', ncm: '07133399', total: 5100 },
    { xProd: 'Oleo de Soja 900ml', ncm: '15071000', total: 4300 },
    { xProd: 'Macarrao Espaguete 500g', ncm: '19021900', total: 3900 },
    { xProd: 'Biscoito Recheado 140g', ncm: '19053100', total: 2800 },
  ];

  let seq = 301;
  let expectedRisk = 0;
  for (const p of products) {
    const calcCbs = p.total * CBS;
    const calcIbs = p.total * IBS;
    // Declara ~15% do devido → divergência HIGH grande
    const declaredCbs = calcCbs * 0.15;
    const declaredIbs = calcIbs * 0.15;
    expectedRisk += calcCbs - declaredCbs + (calcIbs - declaredIbs);
    liveFiles.push({
      name: `nfe-horizonte-${seq}.xml`,
      content: buildXml({
        scenario: 2,
        accessKey44: accessKey(clients.horizonte.cnpj, seq),
        issuerCnpj: clients.horizonte.cnpj,
        xProd: p.xProd,
        ncm: p.ncm,
        total: p.total,
        cbs: declaredCbs,
        ibs: declaredIbs,
        hasIbscbs: true,
        crt: '3',
      }),
    });
    seq += 1;
  }
  // Uma nota conforme (controle)
  liveFiles.push({
    name: 'nfe-horizonte-ok.xml',
    content: buildXml({
      scenario: 1,
      accessKey44: accessKey(clients.horizonte.cnpj, seq),
      issuerCnpj: clients.horizonte.cnpj,
      xProd: 'Agua mineral 500ml CX 12',
      ncm: '22011000',
      total: 1200,
      cbs: 1200 * CBS,
      ibs: 1200 * IBS,
      hasIbscbs: true,
      crt: '3',
    }),
  });
  // Uma sem grupo IBSCBS (CRITICAL)
  liveFiles.push({
    name: 'nfe-horizonte-sem-ibscbs.xml',
    content: buildXml({
      scenario: 4,
      accessKey44: accessKey(clients.horizonte.cnpj, seq + 1),
      issuerCnpj: clients.horizonte.cnpj,
      xProd: 'Kit cestas basicas corporativo',
      ncm: '21069090',
      total: 9500,
      cbs: 0,
      ibs: 0,
      hasIbscbs: false,
      crt: '3',
    }),
  });

  const liveZip = new AdmZip();
  for (const f of liveFiles) {
    liveZip.addFile(f.name, Buffer.from(f.content, 'utf8'));
    writeFileSync(path.join(xmlDir, f.name), f.content);
  }
  const liveZipPath = path.join(xmlDir, 'lote-horizonte-nov2026.zip');
  liveZip.writeZip(liveZipPath);

  // Seed parcial Horizonte (2 notas) para Gestão já ter algo antes do upload ao vivo
  const seedHorizonte = liveFiles.slice(0, 2);
  const hSeed = await uploadZip(
    cookies,
    clients.horizonte.id,
    DEMO.competence,
    seedHorizonte,
  );
  console.log('Horizonte seed parcial', hSeed.batch.status, 'risco estimado live ~', money(expectedRisk));

  // Classificação IA (mock) na Padaria
  const classify = await api('/api/ai/classify/cclasstrib', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients.padaria.id,
      ncm: '22030000',
      cfop: '5102',
      xProd: 'Cerveja artesanal demo catalogo',
      competence: DEMO.competence,
    },
  });
  console.log('IA classify', classify.res.status, classify.json?.status);

  // Precificação Horizonte
  const pricing = await api('/api/pricing/simulate', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients.horizonte.id,
      competence: DEMO.competence,
      title: 'Kit Degustação Horizonte 2027',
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
  const pricingSimulationId = pricing.json?.id ?? pricing.json?.simulation?.id;
  console.log('Pricing', pricing.res.status, pricingSimulationId);

  // Simples Padaria
  const simples = await api('/api/simples/compare', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients.padaria.id,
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
  const simplesSimulationId = simples.json?.id ?? simples.json?.simulation?.id;
  console.log('Simples', simples.res.status, simplesSimulationId);

  // Apuração CBS Horizonte
  const ni = clients.horizonte.cnpj.slice(0, 8);
  const cbsRec = await api('/api/reconciliations/cbs', {
    method: 'POST',
    cookies,
    body: {
      clientId: clients.horizonte.id,
      competence: DEMO.competence,
      payload: {
        ni,
        pa: '12/2026',
        debitos: [
          {
            chave: accessKey(clients.horizonte.cnpj, 901),
            cbs: { apurado: '420.50' },
          },
          {
            chave: accessKey(clients.horizonte.cnpj, 902),
            cbs: { apurado: '188.00' },
          },
          {
            chave: accessKey(clients.horizonte.cnpj, 301),
            cbs: { apurado: '64.80' },
          },
        ],
      },
    },
  });
  if (!cbsRec.res.ok) {
    console.error('Apuração detalhe', cbsRec.res.status, cbsRec.json);
  }
  const reconciliationId = cbsRec.json?.id;
  console.log('Apuração', cbsRec.res.status, reconciliationId, 'risk', cbsRec.json?.totalRiskBrl);

  let reportId = null;
  if (reconciliationId) {
    const report = await api('/api/reports/generate', {
      method: 'POST',
      cookies,
      body: {
        clientId: clients.horizonte.id,
        competence: DEMO.competence,
        type: 'APURACAO_ASSISTIDA_PDF',
        title: 'Apuração assistida Horizonte Dez/2026',
        reconciliationId,
        includeAiSummary: true,
      },
    });
    reportId = report.json?.reportId ?? report.json?.id;
    console.log('Report', report.res.status, reportId);
  } else {
    console.warn('Report pulado — sem reconciliationId');
  }

  // Integração SIEG mock
  const integ = await api('/api/integrations', {
    method: 'POST',
    cookies,
    body: {
      provider: 'SIEG',
      clientId: clients.horizonte.id,
      label: 'Captura SIEG Demo Horizonte',
      credentials: {
        apiKey: 'demo-sieg-key-not-real',
        cnpj: clients.horizonte.cnpj,
      },
    },
  });
  console.log('Integração', integ.res.status, integ.json?.id);

  // 2FA owner no final
  await admin.tenantUser.updateMany({
    where: { tenantId, email: DEMO.ownerEmail },
    data: {
      totpEnabled: true,
      totpSecretEnc: encryptSecret(ownerTotp),
    },
  });

  // Snapshot prioridades para a narração
  const prior = await api(
    `/api/prioridades/summary?competence=${DEMO.competence}`,
    { cookies },
  );

  const meta = {
    ...DEMO,
    tenantId,
    tenantSlug,
    ownerTotpSecret: ownerTotp,
    platformTotpSecret: platformTotp,
    platformUserId: platformUser.id,
    clients: {
      padaria: {
        id: clients.padaria.id,
        cnpj: clients.padaria.cnpj,
        razaoSocial: clients.padaria.razaoSocial,
        expected: 'AMBER',
      },
      horizonte: {
        id: clients.horizonte.id,
        cnpj: clients.horizonte.cnpj,
        razaoSocial: clients.horizonte.razaoSocial,
        expected: 'RED',
      },
      technorte: {
        id: clients.technorte.id,
        cnpj: clients.technorte.cnpj,
        razaoSocial: clients.technorte.razaoSocial,
        expected: 'GREEN',
      },
    },
    liveZipPath,
    liveXmlCount: liveFiles.length,
    expectedLiveRiskBrl: money(expectedRisk),
    pricingSimulationId,
    simplesSimulationId,
    reconciliationId,
    reportId,
    integrationId: integ.json?.id ?? null,
    prioridadesSummary: prior.json,
    mocks: [
      'RTC_ENGINE_MODE=mock',
      'AI_GATEWAY_MODE=mock',
      'STORAGE_MODE=local',
      'CAPTURE_ADAPTER_MODE=mock',
      'NOTIFICATION_ADAPTER_MODE=mock',
    ],
    generatedAt: new Date().toISOString(),
  };

  writeFileSync(
    path.join(outDir, 'demo-credentials.json'),
    JSON.stringify(meta, null, 2),
  );
  writeFileSync(
    path.join(outDir, 'demo-summary-v3.json'),
    JSON.stringify(
      {
        officeName: DEMO.officeName,
        competence: DEMO.competence,
        clients: meta.clients,
        expectedLiveRiskBrl: meta.expectedLiveRiskBrl,
        liveZipPath,
        liveXmlCount: liveFiles.length,
        reportId,
        reconciliationId,
        prioridadesSummary: prior.json,
        mocks: meta.mocks,
      },
      null,
      2,
    ),
  );

  console.log('Seed v3 OK', {
    liveZipPath,
    expectedLiveRiskBrl: money(expectedRisk),
    priorStatus: prior.res.status,
  });
  await admin.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
