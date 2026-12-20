import { Decimal } from 'decimal.js';

export const MONEY_ROUNDING = Decimal.ROUND_HALF_EVEN;

export const DEFAULT_CBS_2027 = new Decimal('0.104');
export const DEFAULT_IBS_2027 = new Decimal('0.001');
export const REDUCTION_60_FACTOR = new Decimal('0.4');

export type PricingScenarioKind = 'PRESERVE_MARGIN' | 'KEEP_PRICE';
export type PricingRateProfileKind = 'STANDARD' | 'REDUCTION_60' | 'CUSTOM';

export type PricingCalcInput = {
  pAtual: string;
  tPc: string;
  tIcms: string;
  cCompraBruto: string;
  credAtualPct: string;
  cf?: string;
  cfPct?: string;
  mAlvo?: string;
  tIcms2027?: string;
  tCbs2027: string;
  tIbs2027: string;
  cLiq2027?: string;
  scenario?: PricingScenarioKind;
};

export type PricingCalcResult = {
  rlAtual: string;
  cLiqAtual: string;
  mAlvo: string;
  cf: string;
  rlNec: string;
  pBase2027: string;
  baseIva: string;
  cbs2027: string;
  ibs2027: string;
  pFinal2027: string;
  variacaoPrecoPct: string;
  margemPreservada: string;
  tributosAtuaisPorDentroPct: string;
  keepPrice: {
    pFinal2027: string;
    pBase2027: string;
    cbs2027: string;
    ibs2027: string;
    margemResultante: string;
  };
  tCbs2027: string;
  tIbs2027: string;
  tIcms2027: string;
};

export function d(value: string | number | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(value);
}

/** Fração se |x|<=1; percentual se |x|>1 (18 → 0.18). IBS 0.1 deve vir como 0.001. */
export function normalizeRateInput(raw: string): Decimal {
  const value = d(raw);
  return value.abs().gt(1) ? value.div(100) : value;
}

export function roundMoney(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, MONEY_ROUNDING);
}

export function moneyStr(value: Decimal): string {
  return roundMoney(value).toFixed(2);
}

export function pctStr(value: Decimal): string {
  return roundMoney(value).toFixed(2);
}

export function resolveFixedCost(
  pAtual: Decimal,
  cf?: string,
  cfPct?: string,
): Decimal {
  if (cf != null && cf !== '') {
    return d(cf);
  }
  if (cfPct != null && cfPct !== '') {
    return pAtual.mul(normalizeRateInput(cfPct));
  }
  return new Decimal(0);
}

export function resolveCbsIbsRates(input: {
  rateProfile?: PricingRateProfileKind;
  tCbs2027?: string;
  tIbs2027?: string;
  engineCbs?: string;
  engineIbs?: string;
}): { tCbs: Decimal; tIbs: Decimal; profile: PricingRateProfileKind } {
  const profile = input.rateProfile ?? 'STANDARD';
  if (profile === 'CUSTOM' || (input.tCbs2027 != null && input.tIbs2027 != null)) {
    return {
      tCbs: normalizeRateInput(input.tCbs2027 ?? DEFAULT_CBS_2027.toString()),
      tIbs: normalizeRateInput(input.tIbs2027 ?? DEFAULT_IBS_2027.toString()),
      profile: 'CUSTOM',
    };
  }

  const baseCbs = input.engineCbs
    ? normalizeRateInput(input.engineCbs)
    : DEFAULT_CBS_2027;
  const baseIbs = input.engineIbs
    ? normalizeRateInput(input.engineIbs)
    : DEFAULT_IBS_2027;

  if (profile === 'REDUCTION_60') {
    return {
      tCbs: baseCbs.mul(REDUCTION_60_FACTOR),
      tIbs: baseIbs.mul(REDUCTION_60_FACTOR),
      profile,
    };
  }

  return { tCbs: baseCbs, tIbs: baseIbs, profile: 'STANDARD' };
}

/**
 * Fórmula exata docs/03 §4.2 — arredonda em 2 casas (ROUND_HALF_EVEN) só na saída.
 */
export function simulatePricing2027(input: PricingCalcInput): PricingCalcResult {
  const pAtual = d(input.pAtual);
  if (pAtual.lte(0)) {
    throw new Error('pAtual deve ser maior que zero');
  }

  const tPc = normalizeRateInput(input.tPc);
  const tIcms = normalizeRateInput(input.tIcms);
  const tIcms2027 = normalizeRateInput(input.tIcms2027 ?? input.tIcms);
  const tCbs = normalizeRateInput(input.tCbs2027);
  const tIbs = normalizeRateInput(input.tIbs2027);
  const cCompra = d(input.cCompraBruto);
  const cred = normalizeRateInput(input.credAtualPct);
  const cf = resolveFixedCost(pAtual, input.cf, input.cfPct);

  // 1–3
  const rlAtual = pAtual.mul(new Decimal(1).minus(tPc).minus(tIcms));
  const cLiqAtual = cCompra.mul(new Decimal(1).minus(cred));
  const mAlvo =
    input.mAlvo != null && input.mAlvo !== ''
      ? d(input.mAlvo)
      : rlAtual.minus(cLiqAtual).minus(cf);

  const cLiq2027 =
    input.cLiq2027 != null && input.cLiq2027 !== ''
      ? d(input.cLiq2027)
      : cLiqAtual;

  // 4–8
  const rlNec = cLiq2027.plus(cf).plus(mAlvo);
  const icmsFactor = new Decimal(1).minus(tIcms2027);
  if (icmsFactor.lte(0)) {
    throw new Error('tIcms2027 deve ser menor que 100%');
  }
  const pBase = rlNec.div(icmsFactor);
  const baseIva = pBase.mul(icmsFactor);
  const cbs = baseIva.mul(tCbs);
  const ibs = baseIva.mul(tIbs);
  const pFinal = pBase.plus(cbs).plus(ibs);
  const delta = pFinal.minus(pAtual).div(pAtual).mul(100);

  const pBaseOut = roundMoney(pBase);
  const cbsOut = roundMoney(cbs);
  const ibsOut = roundMoney(ibs);
  const pFinalOut = roundMoney(pBaseOut.plus(cbsOut).plus(ibsOut));
  const deltaOut = roundMoney(
    pFinalOut.minus(pAtual).div(pAtual).mul(100),
  );

  const keep = computeKeepPrice({
    pAtual,
    tIcms2027,
    tCbs,
    tIbs,
    cLiq2027,
    cf,
  });

  return {
    rlAtual: moneyStr(rlAtual),
    cLiqAtual: moneyStr(cLiqAtual),
    mAlvo: moneyStr(mAlvo),
    cf: moneyStr(cf),
    rlNec: moneyStr(rlNec),
    pBase2027: pBaseOut.toFixed(2),
    baseIva: moneyStr(baseIva),
    cbs2027: cbsOut.toFixed(2),
    ibs2027: ibsOut.toFixed(2),
    pFinal2027: pFinalOut.toFixed(2),
    variacaoPrecoPct: deltaOut.toFixed(2),
    margemPreservada: moneyStr(mAlvo),
    tributosAtuaisPorDentroPct: pctStr(tPc.plus(tIcms).mul(100)),
    keepPrice: keep,
    tCbs2027: tCbs.toFixed(6),
    tIbs2027: tIbs.toFixed(6),
    tIcms2027: tIcms2027.toFixed(6),
  };
}

function computeKeepPrice(input: {
  pAtual: Decimal;
  tIcms2027: Decimal;
  tCbs: Decimal;
  tIbs: Decimal;
  cLiq2027: Decimal;
  cf: Decimal;
}): PricingCalcResult['keepPrice'] {
  const icmsFactor = new Decimal(1).minus(input.tIcms2027);
  const iva = input.tCbs.plus(input.tIbs);
  const factor = new Decimal(1).plus(icmsFactor.mul(iva));
  const pBase = input.pAtual.div(factor);
  const baseIva = pBase.mul(icmsFactor);
  const cbs = baseIva.mul(input.tCbs);
  const ibs = baseIva.mul(input.tIbs);
  const margem = baseIva.minus(input.cLiq2027).minus(input.cf);

  return {
    pFinal2027: moneyStr(input.pAtual),
    pBase2027: moneyStr(pBase),
    cbs2027: moneyStr(cbs),
    ibs2027: moneyStr(ibs),
    margemResultante: moneyStr(margem),
  };
}
