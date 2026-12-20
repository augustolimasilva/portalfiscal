import { Decimal } from 'decimal.js';

import { percentToFraction } from '../fiscal-engine/adapters/mock-fiscal-engine.adapter';

const ROUND = Decimal.ROUND_HALF_EVEN;

export const DEFAULT_CBS_2027 = new Decimal('0.104');
export const DEFAULT_IBS_2027 = new Decimal('0.001');

export type SimplesPremisesInput = {
  faturamentoBrl: string;
  comprasComCreditoBrl: string;
  outrosCustosBrl: string;
  aliquotaEfetivaDas: string;
  pCbsSn: string;
  pIbsSn: string;
  percentualClientesB2b: string;
  tCbsRegular?: string;
  tIbsRegular?: string;
};

export type SimplesSideResult = {
  resultadoBrl: string;
  dasBrl: string;
  cbsSnBrl: string;
  ibsSnBrl: string;
  creditoB2bBrl: string;
  custoB2bBrl: string;
};

export type RegularSideResult = {
  resultadoBrl: string;
  deltaResultadoBrl: string;
  dasResidualBrl: string;
  cbsDebitoBrl: string;
  ibsDebitoBrl: string;
  cbsCreditoBrl: string;
  ibsCreditoBrl: string;
  creditoB2bBrl: string;
  custoB2bBrl: string;
  deltaCustoB2bBrl: string;
};

export type SimplesCompareCalc = {
  premises: {
    faturamentoBrl: string;
    comprasComCreditoBrl: string;
    outrosCustosBrl: string;
    aliquotaEfetivaDas: string;
    pCbsSn: string;
    pIbsSn: string;
    percentualClientesB2b: string;
    tCbsRegular: string;
    tIbsRegular: string;
  };
  simples: SimplesSideResult;
  regular: RegularSideResult;
};

function money(value: Decimal): string {
  return value.toDecimalPlaces(2, ROUND).toFixed(2);
}

function d(value: string): Decimal {
  return new Decimal(value || '0');
}

/**
 * Comparativo Simples Integral vs Regime Regular.
 * Premissas em percentual (7.30, 2.20, 0.03, 100).
 * Crédito B2B Regular usa IVA por dentro: Fat_B2B × t / (1+t).
 * Resultado Regular: DAS residual (sem parcela CBS/IBS do SN) + IVA por fora  sobre Fat e Compras.
 */
export function compareSimplesVsRegular(
  premises: SimplesPremisesInput,
  engine?: {
    simples?: Partial<SimplesSideResult>;
    regularDebitCbs?: string;
    regularDebitIbs?: string;
    regularCreditCbs?: string;
    regularCreditIbs?: string;
    tCbsRegular?: string;
    tIbsRegular?: string;
  },
): SimplesCompareCalc {
  const fat = d(premises.faturamentoBrl);
  const compras = d(premises.comprasComCreditoBrl);
  const outros = d(premises.outrosCustosBrl);
  const dasRate = percentToFraction(premises.aliquotaEfetivaDas);
  const pCbs = percentToFraction(premises.pCbsSn);
  const pIbs = percentToFraction(premises.pIbsSn);
  const b2b = percentToFraction(premises.percentualClientesB2b);
  const tCbs = premises.tCbsRegular
    ? d(premises.tCbsRegular).abs().gt(1)
      ? d(premises.tCbsRegular).div(100)
      : d(premises.tCbsRegular)
    : engine?.tCbsRegular
      ? d(engine.tCbsRegular)
      : DEFAULT_CBS_2027;
  const tIbs = premises.tIbsRegular
    ? d(premises.tIbsRegular).abs().gt(1)
      ? d(premises.tIbsRegular).div(100)
      : d(premises.tIbsRegular)
    : engine?.tIbsRegular
      ? d(engine.tIbsRegular)
      : DEFAULT_IBS_2027;
  const tIva = tCbs.plus(tIbs);

  const dasBrl = fat.mul(dasRate);
  const cbsSn = fat.mul(pCbs);
  const ibsSn = fat.mul(pIbs);
  const creditoB2bSn = fat.mul(b2b).mul(pCbs.plus(pIbs));
  const fatB2b = fat.mul(b2b);
  const custoB2bSn = fatB2b.minus(creditoB2bSn);
  const resultadoSn = fat.minus(dasBrl).minus(compras).minus(outros);

  const simples: SimplesSideResult = {
    resultadoBrl: engine?.simples?.resultadoBrl ?? money(resultadoSn),
    dasBrl: engine?.simples?.dasBrl ?? money(dasBrl),
    cbsSnBrl: engine?.simples?.cbsSnBrl ?? money(cbsSn),
    ibsSnBrl: engine?.simples?.ibsSnBrl ?? money(ibsSn),
    creditoB2bBrl: engine?.simples?.creditoB2bBrl ?? money(creditoB2bSn),
    custoB2bBrl: engine?.simples?.custoB2bBrl ?? money(custoB2bSn),
  };

  const dasResidualRate = Decimal.max(dasRate.minus(pCbs).minus(pIbs), 0);
  const dasResidual = fat.mul(dasResidualRate);

  const cbsDebito = engine?.regularDebitCbs
    ? d(engine.regularDebitCbs)
    : fat.mul(tCbs);
  const ibsDebito = engine?.regularDebitIbs
    ? d(engine.regularDebitIbs)
    : fat.mul(tIbs);
  const cbsCredito = engine?.regularCreditCbs
    ? d(engine.regularCreditCbs)
    : compras.mul(tCbs);
  const ibsCredito = engine?.regularCreditIbs
    ? d(engine.regularCreditIbs)
    : compras.mul(tIbs);

  const ivaLiquido = cbsDebito.plus(ibsDebito).minus(cbsCredito).minus(ibsCredito);
  const resultadoReg = fat
    .minus(dasResidual)
    .minus(compras)
    .minus(outros)
    .minus(ivaLiquido);

  const creditoB2bReg = tIva.isZero()
    ? new Decimal(0)
    : fatB2b.mul(tIva).div(new Decimal(1).plus(tIva));
  const custoB2bReg = fatB2b.minus(creditoB2bReg);

  const simplesResultado = d(simples.resultadoBrl);
  const simplesCustoB2b = d(simples.custoB2bBrl);

  return {
    premises: {
      faturamentoBrl: money(fat),
      comprasComCreditoBrl: money(compras),
      outrosCustosBrl: money(outros),
      aliquotaEfetivaDas: premises.aliquotaEfetivaDas,
      pCbsSn: premises.pCbsSn,
      pIbsSn: premises.pIbsSn,
      percentualClientesB2b: premises.percentualClientesB2b,
      tCbsRegular: tCbs.toFixed(6),
      tIbsRegular: tIbs.toFixed(6),
    },
    simples,
    regular: {
      resultadoBrl: money(resultadoReg),
      deltaResultadoBrl: money(resultadoReg.minus(simplesResultado)),
      dasResidualBrl: money(dasResidual),
      cbsDebitoBrl: money(cbsDebito),
      ibsDebitoBrl: money(ibsDebito),
      cbsCreditoBrl: money(cbsCredito),
      ibsCreditoBrl: money(ibsCredito),
      creditoB2bBrl: money(creditoB2bReg),
      custoB2bBrl: money(custoB2bReg),
      deltaCustoB2bBrl: money(custoB2bReg.minus(simplesCustoB2b)),
    },
  };
}
