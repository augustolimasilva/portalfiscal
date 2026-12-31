export type TenantStatusName =
  | 'TRIAL'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'SUSPENDED'
  | 'CANCELED';

export type TenantAccessLevel = 'FULL' | 'READ_ONLY' | 'BLOCKED';

export type TenantAccessInput = {
  status: TenantStatusName;
  trialEndsAt: Date | null;
  /** `current_period_end` da assinatura mais recente (pode ser null). */
  canceledPeriodEnd: Date | null;
};

/**
 * Política pura de acesso do tenant (CA-69 matriz 1.3 + decisões do Arquiteto).
 * - FULL: ACTIVE, TRIAL vigente, CANCELED com current_period_end > now
 * - READ_ONLY: PAST_DUE, TRIAL com trial_ends_at <= now
 * - BLOCKED: SUSPENDED, CANCELED com current_period_end <= now ou null
 */
export function resolveTenantAccess(
  tenant: TenantAccessInput,
  now: Date = new Date(),
): TenantAccessLevel {
  if (tenant.status === 'SUSPENDED') {
    return 'BLOCKED';
  }

  if (tenant.status === 'CANCELED') {
    if (
      tenant.canceledPeriodEnd == null ||
      tenant.canceledPeriodEnd.getTime() <= now.getTime()
    ) {
      return 'BLOCKED';
    }
    return 'FULL';
  }

  if (tenant.status === 'PAST_DUE') {
    return 'READ_ONLY';
  }

  if (tenant.status === 'TRIAL') {
    if (
      tenant.trialEndsAt != null &&
      tenant.trialEndsAt.getTime() <= now.getTime()
    ) {
      return 'READ_ONLY';
    }
    return 'FULL';
  }

  // ACTIVE
  return 'FULL';
}

export function isOwnerBillingExceptionPath(path: string): boolean {
  const normalized = path.toLowerCase();
  return (
    /\/api\/tenants\/billing(\/|$)/.test(normalized) ||
    /\/api\/tenants\/billing\/checkout(\/|$)/.test(normalized)
  );
}

export function isLogoutPath(method: string, path: string): boolean {
  return (
    method.toUpperCase() === 'POST' &&
    /\/api\/auth\/logout(\/|$|\?)/.test(path.toLowerCase())
  );
}

export function isOwnerBlockedExceptionPath(
  method: string,
  path: string,
): boolean {
  const normalized = path.toLowerCase();
  const upper = method.toUpperCase();
  if (upper === 'GET' && /\/api\/auth\/me(\/|$|\?)/.test(normalized)) {
    return true;
  }
  // Logout é liberado para qualquer papel (ver isLogoutPath no guard).
  if (isLogoutPath(upper, normalized)) {
    return true;
  }
  if (
    (upper === 'GET' || upper === 'POST') &&
    isOwnerBillingExceptionPath(normalized)
  ) {
    return true;
  }
  return false;
}

export function isOwnerRevokeApiKeyPath(method: string, path: string): boolean {
  return (
    method.toUpperCase() === 'DELETE' &&
    /\/api\/api-keys(\/[^/]+)?\/?$/.test(path.toLowerCase())
  );
}
