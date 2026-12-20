import type { AuthMeResponse, ImpersonationMode } from '@/lib/api/types';

/** Mutações de escrita bloqueadas em impersonação `READ_ONLY`. */
export function isReadOnlySession(me: AuthMeResponse): boolean {
  return me.impersonation?.mode === 'READ_ONLY';
}

export function impersonationModeLabel(
  mode: ImpersonationMode | undefined,
): string {
  if (mode === 'READ_ONLY') return 'Somente leitura';
  if (mode === 'DIAGNOSTIC_RETRY') return 'Reprocessamento diagnóstico';
  return 'Impersonação';
}
