/** Rótulos em português para papéis, status, jobs e achados (UX contador). */

import type { TenantRole } from '@/lib/api/types';

const TENANT_ROLE_LABELS: Record<TenantRole, string> = {
  TENANT_OWNER: 'Dono',
  FISCAL_ADMIN: 'Admin fiscal',
  FISCAL_ANALYST: 'Analista fiscal',
  VIEWER: 'Somente leitura',
};

const PLATFORM_ROLE_LABELS: Record<string, string> = {
  PLATFORM_SUPER_ADMIN: 'Super admin',
  PLATFORM_SUPPORT: 'Suporte',
  PLATFORM_SALES_CS: 'Comercial',
};

const CAPTURE_JOB_STATUS_LABELS: Record<string, string> = {
  QUEUED: 'Na fila',
  RUNNING: 'Em andamento',
  COMPLETED: 'Concluído',
  FAILED: 'Falhou',
};

/**
 * Códigos emitidos pelo motor RTC (`FindingCode` em
 * `apps/api/.../fiscal-engine.types.ts`). Fallback genérico — nunca o enum cru.
 */
export const FINDING_CODE_LABELS = {
  CBS_RATE_DIVERGENCE: 'Alíquota de CBS divergente',
  IBS_RATE_DIVERGENCE: 'Alíquota de IBS divergente',
  INVALID_CST: 'CST IBS/CBS inválido',
  CST_CCLASSTRIB_MISMATCH: 'CST incompatível com a classificação tributária',
  MISSING_IBSCBS_GROUP: 'Grupo IBS/CBS ausente',
  UNMAPPED_NCM: 'NCM sem mapeamento oficial',
  XSD_ERROR: 'Erro estrutural no XML',
} as const;

export type KnownFindingCode = keyof typeof FINDING_CODE_LABELS;

export const FINDING_CODE_FALLBACK = 'Divergência fiscal';

export function tenantRoleLabel(role: string): string {
  return TENANT_ROLE_LABELS[role as TenantRole] ?? role;
}

export function platformRoleLabel(role: string): string {
  return PLATFORM_ROLE_LABELS[role] ?? role;
}

export function captureJobStatusLabel(status: string): string {
  return CAPTURE_JOB_STATUS_LABELS[status] ?? status;
}

export function findingCodeLabel(code: string): string {
  if (Object.prototype.hasOwnProperty.call(FINDING_CODE_LABELS, code)) {
    return FINDING_CODE_LABELS[code as KnownFindingCode];
  }
  return FINDING_CODE_FALLBACK;
}

/** Autor do relatório: nome → e-mail → fallback (nunca UUID). */
export function reportAuthorLabel(author: {
  name: string | null;
  email: string | null;
}): string {
  const name = author.name?.trim();
  if (name) return name;
  const email = author.email?.trim();
  if (email) return email;
  return 'Usuário removido';
}

/** KPI de prévia: P_base/P_final legados → rótulos em português. */
export function reportKpiLabel(label: string): string {
  if (label === 'P_base' || label === 'pBase' || label === 'pBase2027') {
    return 'Preço base';
  }
  if (label === 'P_final' || label === 'pFinal' || label === 'pFinal2027') {
    return 'Preço final';
  }
  return label;
}
