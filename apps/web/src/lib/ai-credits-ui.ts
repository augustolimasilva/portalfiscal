import { ErrorCodes } from '@saas-fiscal/shared';

import { isApiError } from '@/lib/api/types';

export const AI_CREDITS_INSUFFICIENT_MESSAGE =
  'Créditos de IA esgotados neste mês. Ajuste o plano ou aguarde a renovação da cota para continuar classificando e explicando com assistência.';

export function isAiCreditsInsufficient(error: unknown): boolean {
  return (
    isApiError(error) && error.code === ErrorCodes.AI_CREDITS_INSUFFICIENT
  );
}

export function aiCreditsLabel(used: number, max: number): string {
  return `${used.toLocaleString('pt-BR')} / ${max.toLocaleString('pt-BR')} créditos de IA`;
}
