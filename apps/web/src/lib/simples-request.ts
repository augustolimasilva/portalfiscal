import type { SimplesCompareRequest } from '@saas-fiscal/shared';

import { percentUiToApiFraction } from './rate-units';

export type SimplesUiPremises = {
  faturamentoBrl: string;
  comprasComCreditoBrl: string;
  outrosCustosBrl: string;
  /**
   * Premissas SN: a API usa `percentToFraction` (sempre /100).
   * Enviar o percentual da UI sem converter (ex.: 0.03 = 0,03%).
   */
  aliquotaEfetivaDasPct: string;
  pCbsSnPct: string;
  pIbsSnPct: string;
  percentualClientesB2bPct: string;
  /**
   * CBS/IBS do Regime Regular: a API usa `|x|<=1 ⇒ fração`.
   * Converter percentual da UI → fração (0,1% → 0.001).
   */
  tCbsRegularPct: string;
  tIbsRegularPct: string;
};

/**
 * Monta o body de `POST /api/simples/compare`.
 * SN permanece em percentual (contrato `percentToFraction`);
 * CBS/IBS regular vão como fração para evitar ambiguidade do IBS 0,1%.
 */
export function buildSimplesCompareRequest(input: {
  clientId: string;
  referenceYear: number;
  premises: SimplesUiPremises;
}): SimplesCompareRequest {
  return {
    clientId: input.clientId,
    referenceYear: input.referenceYear,
    premises: {
      faturamentoBrl: input.premises.faturamentoBrl,
      comprasComCreditoBrl: input.premises.comprasComCreditoBrl,
      outrosCustosBrl: input.premises.outrosCustosBrl,
      aliquotaEfetivaDas: input.premises.aliquotaEfetivaDasPct,
      pCbsSn: input.premises.pCbsSnPct,
      pIbsSn: input.premises.pIbsSnPct,
      percentualClientesB2b: input.premises.percentualClientesB2bPct,
      tCbsRegular: percentUiToApiFraction(input.premises.tCbsRegularPct),
      tIbsRegular: percentUiToApiFraction(input.premises.tIbsRegularPct),
    },
  };
}
