import type { PlatformRole } from '@/lib/api/types';

export type AdminNavItem = {
  href: string;
  label: string;
  roles: PlatformRole[];
};

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  {
    href: '/admin',
    label: 'Dashboard',
    roles: ['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS'],
  },
  {
    href: '/admin/estabelecimentos',
    label: 'Estabelecimentos',
    roles: ['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT'],
  },
  {
    href: '/admin/escritorios',
    label: 'Escritórios',
    roles: ['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS'],
  },
  {
    href: '/admin/auditoria',
    label: 'Auditoria',
    roles: ['PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT'],
  },
];

export function adminNavForRole(role: PlatformRole): AdminNavItem[] {
  return ADMIN_NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export function canManageTenantPlan(role: PlatformRole): boolean {
  return role === 'PLATFORM_SUPER_ADMIN';
}

export function canManageCatalog(role: PlatformRole): boolean {
  return role === 'PLATFORM_SUPER_ADMIN';
}

export function canAccessRf24(role: PlatformRole): boolean {
  return role === 'PLATFORM_SUPER_ADMIN' || role === 'PLATFORM_SUPPORT';
}

export function canAccessAudit(role: PlatformRole): boolean {
  return role === 'PLATFORM_SUPER_ADMIN' || role === 'PLATFORM_SUPPORT';
}

export function canImpersonate(role: PlatformRole): boolean {
  return role === 'PLATFORM_SUPER_ADMIN' || role === 'PLATFORM_SUPPORT';
}
