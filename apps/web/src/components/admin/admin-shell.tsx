'use client';

import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { ThemeToggle } from '@/components/app/theme-toggle';
import { Button } from '@/components/ui/button';
import { platformAuthApi } from '@/lib/api/auth';
import type { PlatformMeResponse } from '@/lib/api/types';
import { adminNavForRole } from '@/lib/admin-nav';
import { platformRoleLabel } from '@/lib/labels-ui';

type AdminShellProps = {
  me: PlatformMeResponse;
  children?: ReactNode;
};

export function AdminShell({ me, children }: AdminShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const navItems = adminNavForRole(me.user.role);

  useEffect(() => {
    if (!drawerOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setDrawerOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  async function logout() {
    setLoggingOut(true);
    try {
      await platformAuthApi.logout();
    } catch {
      // segue para login
    } finally {
      queryClient.clear();
      router.replace('/admin-login');
      router.refresh();
    }
  }

  function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
    return (
      <nav className="flex flex-col gap-1 p-3" aria-label="Backoffice">
        {navItems.map((item) => {
          const active =
            item.href === '/admin'
              ? pathname === '/admin'
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={[
                'inline-flex min-h-touch items-center rounded-md px-3 text-sm font-medium transition',
                active
                  ? 'bg-surface3 text-text'
                  : 'text-text2 hover:bg-surface2 hover:text-text',
              ].join(' ')}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-text">
      <div className="desktop:grid desktop:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="sticky top-0 hidden h-screen border-r border-border bg-bg2 desktop:block">
          <div className="space-y-3 border-b border-border px-4 py-4">
            <span className="inline-flex items-center rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2 py-0.5 text-[11px] font-bold tracking-wide text-indigo uppercase">
              PLATAFORMA INTERNA
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text">
                {me.user.name}
              </p>
              <p className="truncate text-xs text-text3">
                {platformRoleLabel(me.user.role)}
              </p>
            </div>
          </div>
          <NavLinks />
        </aside>

        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-bg/95 px-3 backdrop-blur laptop:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="desktop:hidden px-3"
                aria-expanded={drawerOpen}
                aria-controls="admin-mobile-drawer"
                onClick={() => setDrawerOpen(true)}
              >
                Menu
              </Button>
              <div className="min-w-0 desktop:hidden">
                <span className="inline-flex items-center rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2 py-0.5 text-[10px] font-bold tracking-wide text-indigo uppercase">
                  PLATAFORMA INTERNA
                </span>
                <p className="truncate text-sm font-semibold text-text">
                  {me.user.name}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Button
                type="button"
                variant="ghost"
                disabled={loggingOut}
                onClick={() => void logout()}
              >
                {loggingOut ? 'Saindo…' : 'Sair'}
              </Button>
            </div>
          </header>

          <main className="min-w-0 flex-1 px-3 py-5 laptop:px-6 laptop:py-6">
            {children}
          </main>

          <footer
            data-testid="admin-crc-footer"
            className="border-t border-border px-3 py-4 laptop:px-6"
          >
            <p
              data-testid="admin-crc-disclaimer"
              className="max-w-5xl text-xs leading-relaxed text-text3"
            >
              {CRC_DISCLAIMER}
            </p>
          </footer>
        </div>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 desktop:hidden" id="admin-mobile-drawer">
          <button
            type="button"
            aria-label="Fechar menu"
            className="absolute inset-0 bg-black/60"
            onClick={() => setDrawerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="absolute inset-y-0 left-0 flex w-[min(100%,280px)] flex-col border-r border-border bg-bg2 shadow-brand"
          >
            <div className="flex items-center justify-between border-b border-border px-3 py-3">
              <p id={titleId} className="text-sm font-semibold text-text">
                Navegação
              </p>
              <Button
                ref={closeButtonRef}
                type="button"
                variant="ghost"
                className="px-3"
                onClick={() => setDrawerOpen(false)}
              >
                Fechar
              </Button>
            </div>
            <NavLinks onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
