import { Decimal } from 'decimal.js';

export const MONEY_ROUNDING = Decimal.ROUND_HALF_EVEN;
export const CBS_TOLERANCE = new Decimal('0.01');

export type SourceKind = 'debitos' | 'creditos';

export type ApuracaoItemInput = {
  chave: string;
  apurado: string | number;
  origem?: string | number;
  atualizacao?: string;
};

export type SystemInvoiceInput = {
  accessKey44: string;
  declaredCbsBrl: string | number;
  competence: string;
};

export type ReconciliationRowResult = {
  chave: string;
  status: 'CONCILIADA' | 'DIVERGENTE' | 'AUSENTE_NO_SISTEMA';
  apuradoCbsBrl: string;
  declaradoCbsBrl: string | null;
  diffBrl: string | null;
  riskBrl: string;
  reason?: string;
  competenceSistema?: string | null;
};

export type ReconciliationSummary = {
  sourceKind: SourceKind;
  fiscalRuleVersionId: string;
  matchedCount: number;
  divergentCount: number;
  missingInSystemCount: number;
  totalRiskBrl: string;
  rows: ReconciliationRowResult[];
  naoCruzaveis: Array<{ chave: string; motivo: string }>;
  foraDoEstabelecimento: Array<{ chave: string; cnpjChave: string }>;
  ausentesNaApuracao: Array<{
    chave: string;
    declaradoCbsBrl: string;
    competence: string;
  }>;
};

function d(value: string | number | Decimal): Decimal {
  if (value instanceof Decimal) {
    if (value.isNeg()) {
      throw new Error('valor monetário negativo não permitido');
    }
    return value;
  }
  const raw = typeof value === 'number' ? String(value) : String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`valor monetário inválido: ${raw}`);
  }
  return new Decimal(raw);
}

export function moneyStr(value: Decimal): string {
  return value.toDecimalPlaces(2, MONEY_ROUNDING).toFixed(2);
}

/** Converte `pa` oficial "MM/AAAA" → "YYYY-MM". */
export function convertPaToCompetence(pa: string): string {
  const match = /^(\d{2})\/(\d{4})$/.exec(pa.trim());
  if (!match) {
    throw new Error(`pa inválido: ${pa}`);
  }
  const [, mm, yyyy] = match;
  return `${yyyy}-${mm}`;
}

export function normalizeNi(ni: string): string {
  return ni.replace(/\D/g, '').slice(0, 8);
}

/** CNPJ do emitente na chave de acesso NF-e: posições 7–20 (1-based). */
export function cnpjFromAccessKey(chave44: string): string | null {
  if (!/^\d{44}$/.test(chave44)) return null;
  return chave44.slice(6, 20);
}

export function isCancellationOrigem(origem: string | number | undefined): boolean {
  if (origem === undefined || origem === null || origem === '') return false;
  const n = Number(origem);
  return Number.isFinite(n) && n >= 30 && n <= 34;
}

function parseAtualizacaoMs(atualizacao: string | undefined): number {
  if (!atualizacao) return 0;
  const ms = Date.parse(atualizacao);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Deduplica por chave no mesmo PA: mantém a `atualizacao` mais recente.
 * Cancelamento (origem 30–34) zera o valor apurado.
 */
export function dedupeApuracaoItems(
  items: ApuracaoItemInput[],
): Map<string, { apurado: Decimal; origem?: number }> {
  const best = new Map<
    string,
    { apuradoRaw: Decimal; origem?: number; atualizacaoMs: number }
  >();

  for (const item of items) {
    const chave = item.chave.trim();
    const atualizacaoMs = parseAtualizacaoMs(item.atualizacao);
    const existing = best.get(chave);
    if (existing && existing.atualizacaoMs > atualizacaoMs) {
      continue;
    }
    if (
      existing &&
      existing.atualizacaoMs === atualizacaoMs &&
      existing.atualizacaoMs !== 0
    ) {
      // Empate: mantém o já presente (estável).
      continue;
    }
    const origemNum =
      item.origem !== undefined && item.origem !== ''
        ? Number(item.origem)
        : undefined;
    best.set(chave, {
      apuradoRaw: d(item.apurado),
      origem: Number.isFinite(origemNum) ? origemNum : undefined,
      atualizacaoMs,
    });
  }

  const out = new Map<string, { apurado: Decimal; origem?: number }>();
  for (const [chave, row] of best) {
    const cancelled = isCancellationOrigem(row.origem);
    out.set(chave, {
      apurado: cancelled ? new Decimal(0) : row.apuradoRaw,
      origem: row.origem,
    });
  }
  return out;
}

export type CrossCbsInput = {
  sourceKind: SourceKind;
  clientCnpj: string;
  competence: string;
  fiscalRuleVersionId: string;
  apuracaoItems: ApuracaoItemInput[];
  /** Notas do cliente (qualquer competência) — não filtrar por direction. */
  invoices: SystemInvoiceInput[];
};

/**
 * Cruzamento determinístico CBS Apuração Assistida × invoices.declared_cbs_brl.
 * Não usa saldoDevedor; não soma IBS.
 */
export function crossCbsApuracao(input: CrossCbsInput): ReconciliationSummary {
  const clientRoot = normalizeNi(input.clientCnpj);
  const naoCruzaveis: ReconciliationSummary['naoCruzaveis'] = [];
  const foraDoEstabelecimento: ReconciliationSummary['foraDoEstabelecimento'] =
    [];

  const rawDeduped = dedupeApuracaoItems(input.apuracaoItems);
  const cruzaveis = new Map<string, { apurado: Decimal; origem?: number }>();

  for (const [chave, row] of rawDeduped) {
    if (!/^\d{44}$/.test(chave)) {
      naoCruzaveis.push({
        chave,
        motivo: 'CHAVE_TAMANHO_INVALIDO',
      });
      continue;
    }

    if (input.sourceKind === 'debitos') {
      const cnpjChave = cnpjFromAccessKey(chave);
      if (cnpjChave && cnpjChave !== input.clientCnpj.replace(/\D/g, '')) {
        foraDoEstabelecimento.push({ chave, cnpjChave });
        continue;
      }
    }

    cruzaveis.set(chave, row);
  }

  // Indexa invoices do cliente: preferir match na competência; senão qualquer.
  const byKeySameCompetence = new Map<string, SystemInvoiceInput>();
  const byKeyAny = new Map<string, SystemInvoiceInput>();
  for (const inv of input.invoices) {
    byKeyAny.set(inv.accessKey44, inv);
    if (inv.competence === input.competence) {
      byKeySameCompetence.set(inv.accessKey44, inv);
    }
  }

  const rows: ReconciliationRowResult[] = [];
  let matchedCount = 0;
  let divergentCount = 0;
  let missingInSystemCount = 0;
  let totalRisk = new Decimal(0);

  const usedKeys = new Set<string>();

  for (const [chave, row] of cruzaveis) {
    usedKeys.add(chave);
    const apuradoStr = moneyStr(row.apurado);
    const same = byKeySameCompetence.get(chave);
    const any = byKeyAny.get(chave);

    if (!any) {
      // Ausente no Sistema
      const risk = row.apurado; // 0 se cancelado
      missingInSystemCount += 1;
      totalRisk = totalRisk.plus(risk);
      rows.push({
        chave,
        status: 'AUSENTE_NO_SISTEMA',
        apuradoCbsBrl: apuradoStr,
        declaradoCbsBrl: null,
        diffBrl: null,
        riskBrl: moneyStr(risk),
        reason: isCancellationOrigem(row.origem)
          ? 'CANCELAMENTO_SEM_NOTA'
          : 'MISSING_IN_SYSTEM',
      });
      continue;
    }

    if (!same) {
      // Existe em outra competência → Divergente COMPETENCE_MISMATCH
      const declarado = d(any.declaredCbsBrl);
      const diff = row.apurado.minus(declarado).abs();
      divergentCount += 1;
      totalRisk = totalRisk.plus(diff);
      rows.push({
        chave,
        status: 'DIVERGENTE',
        apuradoCbsBrl: apuradoStr,
        declaradoCbsBrl: moneyStr(declarado),
        diffBrl: moneyStr(diff),
        riskBrl: moneyStr(diff),
        reason: 'COMPETENCE_MISMATCH',
        competenceSistema: any.competence,
      });
      continue;
    }

    const declarado = d(same.declaredCbsBrl);
    const diff = row.apurado.minus(declarado).abs();
    if (diff.lte(CBS_TOLERANCE)) {
      matchedCount += 1;
      rows.push({
        chave,
        status: 'CONCILIADA',
        apuradoCbsBrl: apuradoStr,
        declaradoCbsBrl: moneyStr(declarado),
        diffBrl: moneyStr(diff),
        riskBrl: '0.00',
      });
    } else {
      divergentCount += 1;
      totalRisk = totalRisk.plus(diff);
      rows.push({
        chave,
        status: 'DIVERGENTE',
        apuradoCbsBrl: apuradoStr,
        declaradoCbsBrl: moneyStr(declarado),
        diffBrl: moneyStr(diff),
        riskBrl: moneyStr(diff),
        reason: 'VALUE_MISMATCH',
      });
    }
  }

  // Notas na competência sem chave no arquivo → só informativo (retorno incremental).
  const ausentesNaApuracao: ReconciliationSummary['ausentesNaApuracao'] = [];
  for (const [chave, inv] of byKeySameCompetence) {
    if (usedKeys.has(chave)) continue;
    if (cruzaveis.has(chave)) continue;
    // Também ignora se a chave estava em naoCruzaveis/foraDoEstabelecimento
    if (naoCruzaveis.some((n) => n.chave === chave)) continue;
    if (foraDoEstabelecimento.some((n) => n.chave === chave)) continue;
    ausentesNaApuracao.push({
      chave,
      declaradoCbsBrl: moneyStr(d(inv.declaredCbsBrl)),
      competence: inv.competence,
    });
  }

  return {
    sourceKind: input.sourceKind,
    fiscalRuleVersionId: input.fiscalRuleVersionId,
    matchedCount,
    divergentCount,
    missingInSystemCount,
    totalRiskBrl: moneyStr(totalRisk),
    rows,
    naoCruzaveis,
    foraDoEstabelecimento,
    ausentesNaApuracao,
  };
}

export function detectSourceKind(payload: unknown): SourceKind | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.debitos)) return 'debitos';
  if (Array.isArray(obj.creditos)) return 'creditos';
  return null;
}

/** Extrai itens tipados do payload Zod (cbs.apurado). */
export function extractItemsFromZodPayload(payload: {
  debitos?: Array<{
    chave: string;
    cbs: { apurado: string | number };
    origem?: string | number;
    atualizacao?: string;
  }>;
  creditos?: Array<{
    chave: string;
    cbs: { apurado: string | number };
    origem?: string | number;
    atualizacao?: string;
  }>;
}): { sourceKind: SourceKind; items: ApuracaoItemInput[] } {
  if (payload.debitos) {
    return {
      sourceKind: 'debitos',
      items: payload.debitos.map((row) => ({
        chave: row.chave,
        apurado: row.cbs.apurado,
        origem: row.origem,
        atualizacao: row.atualizacao,
      })),
    };
  }
  if (payload.creditos) {
    return {
      sourceKind: 'creditos',
      items: payload.creditos.map((row) => ({
        chave: row.chave,
        apurado: row.cbs.apurado,
        origem: row.origem,
        atualizacao: row.atualizacao,
      })),
    };
  }
  throw new Error('Payload sem debitos nem creditos');
}

/** Monta chave NF-e de 44 dígitos com CNPJ nas posições 7–20. */
export function buildAccessKey44(cnpj14: string, serial = '000000001'): string {
  const cnpj = cnpj14.replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const seq = serial.replace(/\D/g, '').padStart(9, '0').slice(0, 9);
  // UF(2) + AAMM(4) + CNPJ(14) + mod(2) + serie(3) + nNF(9) + tpEmis(1) + cNF(8) + cDV(1) = 44
  const body = `35${'2512'}${cnpj}55${'001'}${seq}1${'12345678'}`;
  return `${body}0`.slice(0, 44);
}
