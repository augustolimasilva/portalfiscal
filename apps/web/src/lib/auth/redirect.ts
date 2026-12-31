import type { AuthMeResponse, TenantRole } from '../api/types';

export function appHomeForRole(role: TenantRole): string {
  if (role === 'TENANT_OWNER') {
    return '/app/gestao';
  }
  return '/app/prioridades';
}

/** Rotas liberadas ao Dono com tenant BLOCKED (SUSPENDED / CANCELED expirado). */
const BLOCKED_OWNER_ALLOWED_PREFIXES = ['/app/plano', '/app/api-webhooks'];

export function isBlockedOwnerAllowedPath(pathname: string): boolean {
  const path = pathname.split('?')[0] ?? pathname;
  return BLOCKED_OWNER_ALLOWED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * Dono de tenant SUSPENDED ou CANCELED expirado (accessLevel BLOCKED)
 * vai direto para `/app/plano` com CTA de regularização.
 */
export function ownerBlockedRedirectPath(
  me: AuthMeResponse,
  pathname: string,
): string | null {
  if (me.user.role !== 'TENANT_OWNER') return null;
  if (me.impersonation) return null;
  if (me.tenant.accessLevel !== 'BLOCKED') return null;
  if (isBlockedOwnerAllowedPath(pathname)) return null;
  return '/app/plano';
}
