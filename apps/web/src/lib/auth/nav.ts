import type { TenantRole } from '../api/types';

export type AppNavItem = {
  href: string;
  label: string;
  ownerOnly?: boolean;
  hideForRoles?: TenantRole[];
};

export const APP_NAV_ITEMS: AppNavItem[] = [
  { href: '/app/gestao', label: 'Gestão', ownerOnly: true },
  { href: '/app/pareto', label: 'Pareto' },
  { href: '/app/clientes', label: 'Clientes' },
  { href: '/app/catalogo', label: 'Catálogo' },
  { href: '/app/precificacao', label: 'Precificação' },
  { href: '/app/simples', label: 'Simples vs Regular' },
  { href: '/app/apuracao', label: 'Apuração' },
  { href: '/app/relatorios', label: 'Relatórios' },
  {
    href: '/app/equipe',
    label: 'Equipe',
    hideForRoles: ['FISCAL_ANALYST', 'VIEWER'],
  },
  {
    href: '/app/plano',
    label: 'Plano / Billing',
    hideForRoles: ['FISCAL_ANALYST', 'VIEWER'],
  },
  {
    href: '/app/api-webhooks',
    label: 'API & Webhooks',
    hideForRoles: ['FISCAL_ANALYST', 'VIEWER'],
  },
];

export function navItemsForRole(role: TenantRole): AppNavItem[] {
  return APP_NAV_ITEMS.filter((item) => {
    if (item.ownerOnly && role !== 'TENANT_OWNER') {
      return false;
    }
    if (item.hideForRoles?.includes(role)) {
      return false;
    }
    return true;
  });
}
