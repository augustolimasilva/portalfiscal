'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import type { AppNavItem } from '@/lib/auth/nav';
import { tenantRoleLabel } from '@/lib/labels-ui';

type AppSidebarProps = {
  items: AppNavItem[];
  tenantName: string;
  userName: string;
  role: string;
  onNavigate?: () => void;
};

export function AppSidebar({
  items,
  tenantName,
  userName,
  role,
  onNavigate,
}: AppSidebarProps) {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col bg-bg2">
      <div className="border-b border-border px-4 py-4">
        <p className="text-xs font-semibold tracking-[0.18em] text-emerald uppercase">
          FiscoPulse
        </p>
        <p className="mt-2 truncate text-sm font-semibold text-text">{tenantName}</p>
        <p className="truncate text-xs text-text3">
          {userName} · {tenantRoleLabel(role)}
        </p>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Navegação principal">
        <ul className="space-y-1">
          {items.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  className={[
                    'flex min-h-touch items-center rounded-md px-3 text-sm font-medium transition',
                    active
                      ? 'bg-[color:var(--emerald-soft)] text-emerald'
                      : 'text-text2 hover:bg-surface2 hover:text-text',
                  ].join(' ')}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
