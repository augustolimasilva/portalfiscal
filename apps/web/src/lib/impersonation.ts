import type { AuthMeResponse, ImpersonationMode } from '@/lib/api/types';

/** Mutações de escrita bloqueadas em impersonação `READ_ONLY`. */
export function isReadOnlySession(me: AuthMeResponse): boolean {
  return me.impersonation?.mode === 'READ_ONLY';
}

/** Upload de lote: OWNER/ADMIN/ANALYST; VIEWER e READ_ONLY bloqueados. */
export function canMutateBatches(me: AuthMeResponse): boolean {
  if (isReadOnlySession(me)) return false;
  return me.user.role !== 'VIEWER';
}

/** PATCH de status de achado: VIEWER e READ_ONLY não podem alterar. */
export function canUpdateFindingStatus(me: AuthMeResponse): boolean {
  if (isReadOnlySession(me)) return false;
  return me.user.role !== 'VIEWER';
}

/**
 * Classificar/aprovar catálogo, explicar achado/precificação com IA.
 * VIEWER e impersonação READ_ONLY bloqueados (débito de crédito / mutação).
 */
export function canUseAiMutations(me: AuthMeResponse): boolean {
  if (isReadOnlySession(me)) return false;
  return me.user.role !== 'VIEWER';
}

/** Simulações de precificação e Simples vs Regular. */
export function canRunSimulations(me: AuthMeResponse): boolean {
  if (isReadOnlySession(me)) return false;
  return me.user.role !== 'VIEWER';
}

export function impersonationModeLabel(
  mode: ImpersonationMode | undefined,
): string {
  if (mode === 'READ_ONLY') return 'Somente leitura';
  if (mode === 'DIAGNOSTIC_RETRY') return 'Reprocessamento diagnóstico';
  return 'Impersonação';
}
