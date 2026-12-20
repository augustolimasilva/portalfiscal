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

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  processEntities: false,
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

function text(value: unknown, fallback = ''): string {
  if (value == null) return fallback;
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'object' && '#text' in (value as object)) {
    return String((value as { '#text': unknown })['#text']);
  }
  return fallback;
}

function money(value: unknown): string {
  const n = Number(text(value, '0').replace(',', '.'));
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

/**
 * Extrai campos fiscais mínimos de NF-e/NFC-e (com ou sem grupos IBSCBS).
 * Aceita XMLs de teste simplificados usados nos cenários mock.
 */
export function parseFiscalXml(xmlContent: string): ParsedInvoice {
  assertNoDoctypeOrEntity(xmlContent);
  const root = parser.parse(xmlContent) as Record<string, unknown>;

  // Formato simplificado de teste: <nfeSimulado>...</nfeSimulado>
  if (root.nfeSimulado || root.NFeSimulado) {
    return parseSimulado(root.nfeSimulado ?? root.NFeSimulado);
  }

  const nfe =
    dig(root, 'nfeProc', 'NFe') ??
    dig(root, 'NFe') ??
    dig(root, 'nfeProc') ??
    root;

  const infNFe =
    dig(nfe, 'infNFe') ??
    dig(nfe, 'NFe', 'infNFe') ??
    dig(root, 'infNFe');

  const ide = dig(infNFe, 'ide') ?? {};
  const emit = dig(infNFe, 'emit') ?? {};
  const dest = dig(infNFe, 'dest') ?? {};
  const total = dig(infNFe, 'total') ?? {};
  const prot = dig(root, 'nfeProc', 'protNFe', 'infProt') ?? {};

  const accessKey44 =
    text(dig(prot, 'chNFe')) ||
    text(dig(infNFe, '@_Id')).replace(/^NFe/i, '') ||
    text(dig(ide, 'cNF')).padStart(44, '0').slice(0, 44);

  if (!/^\d{44}$/.test(accessKey44)) {
    throw new Error(`Chave de acesso inválida: ${accessKey44}`);
  }

  const mod = text(dig(ide, 'mod'), '55');
  const docType: ParsedInvoice['docType'] =
    mod === '65' ? 'NFCE' : mod === '57' ? 'CTE' : 'NFE';

  const dhEmi = text(dig(ide, 'dhEmi') ?? dig(ide, 'dEmi'), new Date().toISOString());
  const issuedAt = new Date(dhEmi);

  const detItems = asArray(dig(infNFe, 'det') as object | object[]);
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
      dig(gIBSCBS, 'CST') ?? dig(ibscbs, 'CST') ?? dig(imposto, 'CST'),
    );
    const cClass = text(
      dig(gIBSCBS, 'cClassTrib') ??
        dig(ibscbs, 'cClassTrib') ??
        dig(imposto, 'cClassTrib'),
    );

    const cbsVal = money(
      dig(gIBSCBS, 'vCBS') ?? dig(ibscbs, 'vCBS') ?? dig(imposto, 'vCBS'),
    );
    const ibsVal = money(
      dig(gIBSCBS, 'vIBS') ?? dig(ibscbs, 'vIBS') ?? dig(imposto, 'vIBS'),
    );

    return {
      itemNumber: Number(text(dig(det, '@_nItem'), String(index + 1))),
      productCode: text(dig(prod, 'cProd')) || undefined,
      xProd: text(dig(prod, 'xProd'), 'ITEM'),
      ncm: text(dig(prod, 'NCM'), '00000000').padStart(8, '0').slice(0, 8),
      cfop: text(dig(prod, 'CFOP'), '5102').slice(0, 4),
      quantity: text(dig(prod, 'qCom'), '1'),
      unitValueBrl: money(dig(prod, 'vUnCom')),
      totalValueBrl: money(dig(prod, 'vProd')),
      declaredCst: cst || undefined,
      declaredCclasstrib: cClass || undefined,
      declaredCbsBrl: cbsVal,
      declaredIbsBrl: ibsVal,
      hasIbscbsGroup,
    };
  });

  const declaredCbs = items
    .reduce((acc, item) => acc + Number(item.declaredCbsBrl), 0)
    .toFixed(2);
  const declaredIbs = items
    .reduce((acc, item) => acc + Number(item.declaredIbsBrl), 0)
    .toFixed(2);

  const crt = Number(text(dig(emit, 'CRT'), '0')) || undefined;

  return {
    accessKey44,
    docType,
    direction: 'OUTBOUND',
    issuedAt: Number.isNaN(issuedAt.getTime()) ? new Date() : issuedAt,
    issuerCnpj: text(dig(emit, 'CNPJ'), '00000000000000')
      .replace(/\D/g, '')
      .padStart(14, '0')
      .slice(0, 14),
    recipientCnpj: text(dig(dest, 'CNPJ')).replace(/\D/g, '') || undefined,
    totalAmountBrl: money(
      dig(total, 'ICMSTot', 'vNF') ?? dig(total, 'vNF') ?? '0',
    ),
    declaredCbsBrl: declaredCbs,
    declaredIbsBrl: declaredIbs,
    crt,
    items:
      items.length > 0
        ? items
        : [
            {
              itemNumber: 1,
              xProd: 'ITEM',
              ncm: '00000000',
              cfop: '5102',
              quantity: '1',
              unitValueBrl: '0.00',
              totalValueBrl: '0.00',
              declaredCbsBrl: '0.00',
              declaredIbsBrl: '0.00',
              hasIbscbsGroup: false,
            },
          ],
  };
}

function parseSimulado(node: unknown): ParsedInvoice {
  const n = node as Record<string, unknown>;
  const accessKey44 = text(n.accessKey44 ?? n.chNFe).padStart(44, '0').slice(0, 44);
  const items = asArray(n.item ?? n.items).map((raw, index) => {
    const item = raw as Record<string, unknown>;
    const hasIbscbsGroup =
      text(item.hasIbscbsGroup, 'true') !== 'false' &&
      item.hasIbscbsGroup !== false;
    return {
      itemNumber: Number(text(item.itemNumber, String(index + 1))),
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
    issuerCnpj: text(n.issuerCnpj, '11111111000191').replace(/\D/g, ''),
    recipientCnpj: text(n.recipientCnpj).replace(/\D/g, '') || undefined,
    totalAmountBrl: money(n.totalAmountBrl),
    declaredCbsBrl: money(n.declaredCbsBrl),
    declaredIbsBrl: money(n.declaredIbsBrl),
    crt: Number(text(n.crt, '3')) || 3,
    items,
  };
}
