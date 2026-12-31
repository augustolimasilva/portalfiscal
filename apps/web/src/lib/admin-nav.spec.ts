import { describe, expect, it } from 'vitest';

import {
  adminNavForRole,
  canAccessAudit,
  canAccessRf24,
  canImpersonate,
  canManageTenantPlan,
} from './admin-nav';

describe('adminNavForRole', () => {
  it('SALES_CS vê dashboard e escritórios', () => {
    const items = adminNavForRole('PLATFORM_SALES_CS').map((i) => i.href);
    expect(items).toEqual(['/admin', '/admin/escritorios']);
  });

  it('SUPPORT vê RF-24 e auditoria, sem override', () => {
    const items = adminNavForRole('PLATFORM_SUPPORT').map((i) => i.href);
    expect(items).toContain('/admin/estabelecimentos');
    expect(items).toContain('/admin/auditoria');
    expect(canManageTenantPlan('PLATFORM_SUPPORT')).toBe(false);
    expect(canAccessRf24('PLATFORM_SUPPORT')).toBe(true);
    expect(canAccessAudit('PLATFORM_SUPPORT')).toBe(true);
    expect(canImpersonate('PLATFORM_SUPPORT')).toBe(true);
  });

  it('SUPER_ADMIN tem tudo', () => {
    expect(adminNavForRole('PLATFORM_SUPER_ADMIN')).toHaveLength(4);
    expect(canManageTenantPlan('PLATFORM_SUPER_ADMIN')).toBe(true);
  });
});
