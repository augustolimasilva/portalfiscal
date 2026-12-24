import type { TenantRole } from '../api/types';

export function appHomeForRole(role: TenantRole): string {
  if (role === 'TENANT_OWNER') {
    return '/app/gestao';
  }
  return '/app/prioridades';
}
