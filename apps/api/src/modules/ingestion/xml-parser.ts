import { XMLParser } from 'fast-xml-parser';

export type ParsedInvoiceItem = {
  itemNumber: number;
  productCode?: string;
  xProd: string;
  ncm: string;
  cfop: string;
  quantity: string;
  unitValueBrl: string;
  totalValueBrl: string;
  declaredCst?: string;
  declaredCclasstrib?: string;
  declaredCbsBrl: string;
  declaredIbsBrl: string;
  hasIbscbsGroup: boolean;
};

export type ParsedInvoice = {
  accessKey44: string;
  docType: 'NFE' | 'NFCE' | 'NFSE' | 'CTE';
  direction: 'INBOUND' | 'OUTBOUND';
  issuedAt: Date;
  issuerCnpj: string;
  recipientCnpj?: string;
  totalAmountBrl: string;
  declaredCbsBrl: string;
  declaredIbsBrl: string;
  crt?: number;
  items: ParsedInvoiceItem[];
};

/**
 * parseTagValue/parseAttributeValue = false evita que chaves de 44 dígitos
 * (e códigos com zeros à esquerda: CST, cClassTrib, NCM, CNPJ) virem Number
 * e percam precisão / zeros (ex.: 3.526e+43, CST "000" → "0").
 */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  processEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

function assertNoDoctypeOrEntity(xmlContent: string): void {
  if (/<!DOCTYPE/i.test(xmlContent) || /<!ENTITY/i.test(xmlContent)) {
    throw new Error('XML com DOCTYPE/ENTITY não é permitido');
  }
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function dig(obj: unknown, ...keys: string[]): unknown {
  let current: unknown = obj;
  for (const key of keys) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** Preserva literal textual (nunca Number → notação científica). */
function text(value: unknown, fallback = ''): string {
  if (value == null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback;
    if (Number.isInteger(value) && Math.abs(value) >= 1e15) {
      return value.toLocaleString('fullwide', { useGrouping: false });
    }
    return String(value);
  }
  if (typeof value === 'object' && '#text' in (value as object)) {
    return text((value as { '#text': unknown })['#text'], fallback);
  }
  return fallback;
}

function money(value: unknown): string {
  const raw = text(value, '0').replace(',', '.');
  const n = Number(raw);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

function moneyOrUndefined(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'object' && !('#text' in (value as object))) {
    return undefined;
  }
  const raw = text(value).trim();
  if (!raw) return undefined;
  return money(raw);
}

function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(text(value, String(fallback)));
  return Number.isFinite(n) ? n : fallback;
}

function digitsOnly(value: unknown): string {
  return text(value).replace(/\D/g, '');
}

function requireAccessKey44(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const digits = digitsOnly(candidate);
    if (/^\d{44}$/.test(digits)) {
      return digits;
    }
  }
  throw new Error('Chave de acesso inválida ou ausente (exige 44 dígitos)');
}

/**
 * NT 2025.002-RTC: vCBS oficial em gIBSCBS/gCBS/vCBS.
 * Mantém fallbacks usados nos XMLs de teste.
 */
function extractDeclaredCbs(
  gIBSCBS: unknown,
  ibscbs: unknown,
  imposto: unknown,
): string {
  return (
    moneyOrUndefined(dig(gIBSCBS, 'gCBS', 'vCBS')) ??
    moneyOrUndefined(dig(gIBSCBS, 'vCBS')) ??
    moneyOrUndefined(dig(ibscbs, 'gCBS', 'vCBS')) ??
    moneyOrUndefined(dig(ibscbs, 'vCBS')) ??
    moneyOrUndefined(dig(imposto, 'vCBS')) ??
    '0.00'
  );
}

/**
 * IBS declarado: gIBSCBS/vIBS, ou soma gIBSUF/vIBSUF + gIBSMun/vIBSMun.
 */
function extractDeclaredIbs(
  gIBSCBS: unknown,
  ibscbs: unknown,
  imposto: unknown,
): string {
  const direct =
    moneyOrUndefined(dig(gIBSCBS, 'vIBS')) ??
    moneyOrUndefined(dig(ibscbs, 'vIBS')) ??
    moneyOrUndefined(dig(imposto, 'vIBS'));
  if (direct !== undefined) {
    return direct;
  }

  const vUf =
    moneyOrUndefined(dig(gIBSCBS, 'gIBSUF', 'vIBSUF')) ??
    moneyOrUndefined(dig(ibscbs, 'gIBSUF', 'vIBSUF'));
  const vMun =
    moneyOrUndefined(dig(gIBSCBS, 'gIBSMun', 'vIBSMun')) ??
    moneyOrUndefined(dig(ibscbs, 'gIBSMun', 'vIBSMun'));

  if (vUf === undefined && vMun === undefined) {
    return '0.00';
  }
  const sum = Number(vUf ?? '0') + Number(vMun ?? '0');
  return Number.isFinite(sum) ? sum.toFixed(2) : '0.00';
}

function resolveNFeNodes(
  root: Record<string, unknown>,
): Array<{ nfe: unknown; prot?: unknown }> {
  const envi = dig(root, 'enviNFe');
  if (envi != null) {
    return asArray(dig(envi, 'NFe')).map((nfe) => ({ nfe }));
  }

  const fromProc = dig(root, 'nfeProc', 'NFe');
  if (fromProc != null) {
    return [
      {
        nfe: fromProc,
        prot: dig(root, 'nfeProc', 'protNFe', 'infProt'),
      },
    ];
  }

  if (root.NFe != null) {
    return asArray(root.NFe).map((nfe) => ({ nfe }));
  }

  // Alguns payloads trazem infNFe na raiz
  if (dig(root, 'infNFe') != null) {
    return [{ nfe: root }];
  }

  return [];
}

function parseNFeDocument(
  nfe: unknown,
  prot: unknown | undefined,
): ParsedInvoice {
  const infNFe =
    dig(nfe, 'infNFe') ?? dig(nfe, 'NFe', 'infNFe') ?? undefined;

  if (infNFe == null || typeof infNFe !== 'object') {
    throw new Error('XML sem infNFe');
  }

  const ide = dig(infNFe, 'ide') ?? {};
  const emit = dig(infNFe, 'emit') ?? {};
  const dest = dig(infNFe, 'dest') ?? {};
  const total = dig(infNFe, 'total') ?? {};

  const accessKey44 = requireAccessKey44(
    dig(prot, 'chNFe'),
    text(dig(infNFe, '@_Id')).replace(/^NFe/i, ''),
  );

  const mod = text(dig(ide, 'mod'), '55');
  const docType: ParsedInvoice['docType'] =
    mod === '65' ? 'NFCE' : mod === '57' ? 'CTE' : 'NFE';

  const dhEmi = text(
    dig(ide, 'dhEmi') ?? dig(ide, 'dEmi'),
    new Date().toISOString(),
  );
  const issuedAt = new Date(dhEmi);

  const detItems = asArray(dig(infNFe, 'det') as object | object[]);
  if (detItems.length === 0) {
    throw new Error('XML sem itens (det) em infNFe');
  }

  const items: ParsedInvoiceItem[] = detItems.map((det, index) => {
    const prod = dig(det, 'prod') ?? {};
    const imposto = dig(det, 'imposto') ?? {};
    const ibscbs =
      dig(imposto, 'IBSCBS') ??
      dig(imposto, 'IBSCBSTot') ??
      dig(det, 'IBSCBS');
    const gIBSCBS = dig(ibscbs, 'gIBSCBS') ?? ibscbs ?? {};
    const hasIbscbsGroup = ibscbs != null;

    const cst = text(
      dig(ibscbs, 'CST') ?? dig(gIBSCBS, 'CST') ?? dig(imposto, 'CST'),
    );
    const cClass = text(
      dig(ibscbs, 'cClassTrib') ??
        dig(gIBSCBS, 'cClassTrib') ??
        dig(imposto, 'cClassTrib'),
    );

    return {
      itemNumber: finiteNumber(dig(det, '@_nItem'), index + 1),
      productCode: text(dig(prod, 'cProd')) || undefined,
      xProd: text(dig(prod, 'xProd'), 'ITEM'),
      ncm: text(dig(prod, 'NCM'), '00000000').padStart(8, '0').slice(0, 8),
      cfop: text(dig(prod, 'CFOP'), '5102').slice(0, 4),
      quantity: text(dig(prod, 'qCom'), '1'),
      unitValueBrl: money(dig(prod, 'vUnCom')),
      totalValueBrl: money(dig(prod, 'vProd')),
      declaredCst: cst || undefined,
      declaredCclasstrib: cClass || undefined,
      declaredCbsBrl: extractDeclaredCbs(gIBSCBS, ibscbs, imposto),
      declaredIbsBrl: extractDeclaredIbs(gIBSCBS, ibscbs, imposto),
      hasIbscbsGroup,
    };
  });

  const declaredCbs = items
    .reduce((acc, item) => {
      const n = Number(item.declaredCbsBrl);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0)
    .toFixed(2);
  const declaredIbs = items
    .reduce((acc, item) => {
      const n = Number(item.declaredIbsBrl);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0)
    .toFixed(2);

  const crtRaw = finiteNumber(dig(emit, 'CRT'), 0);
  const crt = crtRaw > 0 ? crtRaw : undefined;

  return {
    accessKey44,
    docType,
    direction: 'OUTBOUND',
    issuedAt: Number.isNaN(issuedAt.getTime()) ? new Date() : issuedAt,
    issuerCnpj: digitsOnly(dig(emit, 'CNPJ') || '00000000000000')
      .padStart(14, '0')
      .slice(0, 14),
    recipientCnpj: (() => {
      const digits = digitsOnly(dig(dest, 'CNPJ'));
      return digits.length > 0 ? digits : undefined;
    })(),
    totalAmountBrl: money(
      dig(total, 'ICMSTot', 'vNF') ?? dig(total, 'vNF') ?? '0',
    ),
    declaredCbsBrl: declaredCbs,
    declaredIbsBrl: declaredIbs,
    crt,
    items,
  };
}

/**
 * Extrai um ou mais documentos fiscais de um XML (nfeProc, NFe, enviNFe).
 */
export function parseFiscalXmlDocuments(xmlContent: string): ParsedInvoice[] {
  assertNoDoctypeOrEntity(xmlContent);
  const root = parser.parse(xmlContent) as Record<string, unknown>;

  if (root.nfeSimulado || root.NFeSimulado) {
    return [parseSimulado(root.nfeSimulado ?? root.NFeSimulado)];
  }

  const nodes = resolveNFeNodes(root);
  if (nodes.length === 0) {
    throw new Error('XML sem NFe/infNFe reconhecível');
  }

  return nodes.map(({ nfe, prot }) => parseNFeDocument(nfe, prot));
}

/**
 * Extrai o primeiro documento fiscal do XML.
 * Aceita XMLs de teste simplificados (`nfeSimulado`) e envelopes oficiais.
 */
export function parseFiscalXml(xmlContent: string): ParsedInvoice {
  const docs = parseFiscalXmlDocuments(xmlContent);
  const first = docs[0];
  if (!first) {
    throw new Error('XML sem NFe/infNFe reconhecível');
  }
  return first;
}

function parseSimulado(node: unknown): ParsedInvoice {
  const n = node as Record<string, unknown>;
  const accessKey44 = requireAccessKey44(n.accessKey44 ?? n.chNFe);

  const items = asArray(n.item ?? n.items).map((raw, index) => {
    const item = raw as Record<string, unknown>;
    const hasIbscbsGroup =
      text(item.hasIbscbsGroup, 'true') !== 'false' &&
      item.hasIbscbsGroup !== false;
    return {
      itemNumber: finiteNumber(item.itemNumber, index + 1),
      productCode: text(item.productCode) || undefined,
      xProd: text(item.xProd, 'ITEM'),
      ncm: text(item.ncm, '22030000').padStart(8, '0').slice(0, 8),
      cfop: text(item.cfop, '5102').slice(0, 4),
      quantity: text(item.quantity, '1'),
      unitValueBrl: money(item.unitValueBrl ?? item.vUnCom),
      totalValueBrl: money(item.totalValueBrl ?? item.vProd),
      declaredCst: text(item.cst ?? item.declaredCst) || undefined,
      declaredCclasstrib:
        text(item.cClassTrib ?? item.declaredCclasstrib) || undefined,
      declaredCbsBrl: money(item.declaredCbsBrl ?? item.vCBS),
      declaredIbsBrl: money(item.declaredIbsBrl ?? item.vIBS),
      hasIbscbsGroup,
    };
  });

  return {
    accessKey44,
    docType: 'NFE',
    direction: 'OUTBOUND',
    issuedAt: new Date(text(n.issuedAt, new Date().toISOString())),
    issuerCnpj: digitsOnly(n.issuerCnpj || '11111111000191'),
    recipientCnpj: (() => {
      const digits = digitsOnly(n.recipientCnpj);
      return digits.length > 0 ? digits : undefined;
    })(),
    totalAmountBrl: money(n.totalAmountBrl),
    declaredCbsBrl: money(n.declaredCbsBrl),
    declaredIbsBrl: money(n.declaredIbsBrl),
    crt: finiteNumber(n.crt, 3) || 3,
    items,
  };
}
