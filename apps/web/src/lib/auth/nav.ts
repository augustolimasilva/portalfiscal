import type { TenantRole } from '../api/types';

export type AppNavItem = {
  href: string;
  label: string;
  ownerOnly?: boolean;
};

export const APP_NAV_ITEMS: AppNavItem[] = [
  { href: '/app/gestao', label: 'Gestão', ownerOnly: true },
  { href: '/app/prioridades', label: 'Prioridades' },
  { href: '/app/clientes', label: 'Clientes' },
  { href: '/app/catalogo', label: 'Catálogo' },
  { href: '/app/precificacao', label: 'Precificação' },
  { href: '/app/simples', label: 'Simples vs Regular' },
  { href: '/app/apuracao', label: 'Apuração' },
  { href: '/app/relatorios', label: 'Relatórios' },
  { href: '/app/equipe', label: 'Equipe', ownerOnly: true },
  { href: '/app/plano', label: 'Plano / Billing', ownerOnly: true },
  { href: '/app/api-webhooks', label: 'API & Webhooks', ownerOnly: true },
];

export function navItemsForRole(role: TenantRole): AppNavItem[] {
  return APP_NAV_ITEMS.filter((item) => {
    if (item.ownerOnly && role !== 'TENANT_OWNER') {
      return false;
    }
    return true;
  });
}
