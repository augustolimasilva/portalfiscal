/** Rótulos em português para papéis, status e jobs (UX contador). */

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

export function tenantRoleLabel(role: string): string {
  return TENANT_ROLE_LABELS[role as TenantRole] ?? role;
}

export function platformRoleLabel(role: string): string {
  return PLATFORM_ROLE_LABELS[role] ?? role;
}

export function captureJobStatusLabel(status: string): string {
  return CAPTURE_JOB_STATUS_LABELS[status] ?? status;
}
