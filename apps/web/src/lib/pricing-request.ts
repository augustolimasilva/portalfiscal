import type {
  PricingRateProfile,
  PricingSimulateRequest,
} from '@saas-fiscal/shared';

import { percentUiToApiFraction } from './rate-units';

export type PricingUiInputs = {
  clientId: string;
  competence: string;
  title: string;
  rateProfile: PricingRateProfile;
  /** Percentuais / valores exibidos na UI (não frações). */
  pAtual: string;
  tPcPct: string;
  tIcmsPct: string;
  cCompraBruto: string;
  credAtualPct: string;
  cf: string;
  mAlvo: string;
  tCbs2027Pct: string;
  tIbs2027Pct: string;
  codigoProduto?: string;
  descricao?: string;
};

/**
 * Monta o body de `POST /api/pricing/simulate` convertendo alíquotas da UI
 * (percentual) para a unidade dual da API (`|x|<=1` = fração).
 */
export function buildPricingSimulateRequest(
  input: PricingUiInputs,
): PricingSimulateRequest {
  const tCbs = percentUiToApiFraction(input.tCbs2027Pct);
  const tIbs = percentUiToApiFraction(input.tIbs2027Pct);

  return {
    clientId: input.clientId,
    competence: input.competence,
    title: input.title,
    scenario: 'PRESERVE_MARGIN',
    rateProfile: input.rateProfile === 'CUSTOM' ? 'CUSTOM' : input.rateProfile,
    ...(input.rateProfile === 'CUSTOM'
      ? { tCbs2027: tCbs, tIbs2027: tIbs }
      : {}),
    items: [
      {
        codigoProduto: input.codigoProduto ?? 'SKU-DEMO',
        descricao: input.descricao,
        pAtual: input.pAtual,
        tPc: percentUiToApiFraction(input.tPcPct),
        tIcms: percentUiToApiFraction(input.tIcmsPct),
        cCompraBruto: input.cCompraBruto,
        credAtualPct: percentUiToApiFraction(input.credAtualPct),
        cf: input.cf,
        mAlvo: input.mAlvo,
        tCbs2027: tCbs,
        tIbs2027: tIbs,
        rateProfile: input.rateProfile,
      },
    ],
  };
}
