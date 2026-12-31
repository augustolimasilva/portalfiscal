'use client';

import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { ImpersonationBanner } from '@/components/app/impersonation-banner';
import { AppSidebar } from '@/components/app/app-sidebar';
import { TenantAccessBanner } from '@/components/app/tenant-access-banner';
import { ThemeToggle } from '@/components/app/theme-toggle';
import { Button } from '@/components/ui/button';
import { tenantAuthApi } from '@/lib/api/auth';
import type { AuthMeResponse } from '@/lib/api/types';
import { navItemsForRole } from '@/lib/auth/nav';
import { tenantRoleLabel } from '@/lib/labels-ui';

type AppShellProps = {
  me: AuthMeResponse;
  children: ReactNode;
};

export function AppShell({ me, children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const navItems = navItemsForRole(me.user.role);
  const hideShellAccessBanner =
    pathname === '/app/plano' || pathname.startsWith('/app/plano/');

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  async function logout() {
    if (me.impersonation) {
      return;
    }
    setLoggingOut(true);
    try {
      await tenantAuthApi.logout();
    } catch {
      // Mesmo com falha, limpa a área autenticada no cliente.
    } finally {
      queryClient.clear();
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="min-h-screen bg-bg text-text">
      {me.impersonation ? (
        <ImpersonationBanner
          tenantName={me.tenant.name}
          mode={me.impersonation.mode}
          expiresAt={me.impersonation.expiresAt}
        />
      ) : null}

      <div className="desktop:grid desktop:grid-cols-[240px_minmax(0,1fr)]">
        <aside
          className={[
            'sticky hidden border-r border-border desktop:block',
            me.impersonation
              ? 'top-[var(--impersonation-banner-height,0px)] h-[calc(100vh-var(--impersonation-banner-height,0px))]'
              : 'top-0 h-screen',
          ].join(' ')}
        >
          <AppSidebar
            items={navItems}
            tenantName={me.tenant.name}
            userName={me.user.name}
            role={me.user.role}
          />
        </aside>

        <div className="flex min-w-0 flex-col">
          <header
            className={[
              'sticky z-30 flex min-h-14 items-center justify-between gap-3 border-b border-border bg-bg/95 px-3 backdrop-blur laptop:px-4',
              me.impersonation
                ? 'top-[var(--impersonation-banner-height,0px)]'
                : 'top-0',
            ].join(' ')}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="desktop:hidden px-3"
                aria-expanded={drawerOpen}
                aria-controls="app-mobile-drawer"
                onClick={() => setDrawerOpen(true)}
              >
                Menu
              </Button>
              <div className="min-w-0 desktop:hidden">
                <p className="truncate text-sm font-semibold text-text">
                  {me.tenant.name}
                </p>
                <p className="truncate text-xs text-text3">
                  {tenantRoleLabel(me.user.role)}
                </p>
              </div>
              <p className="hidden text-sm text-text2 desktop:block">
                Plano {me.tenant.planCode} · {me.quotas.clientsUsed}/
                {me.quotas.clientsMax} CNPJs
              </p>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              {me.impersonation ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={loggingOut}
                  onClick={() => void logout()}
                >
                  {loggingOut ? 'Saindo…' : 'Sair'}
                </Button>
              )}
            </div>
          </header>

          <main className="min-w-0 flex-1 space-y-4 px-3 py-5 laptop:px-6 laptop:py-6">
            {hideShellAccessBanner ? null : <TenantAccessBanner me={me} />}
            {children}
          </main>

          <footer
            data-testid="app-crc-footer"
            className="border-t border-border px-3 py-4 laptop:px-6"
          >
            <p
              data-testid="app-crc-disclaimer"
              className="max-w-5xl text-xs leading-relaxed text-text3"
            >
              {CRC_DISCLAIMER}
            </p>
          </footer>
        </div>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 desktop:hidden" id="app-mobile-drawer">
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
            <AppSidebar
              items={navItems}
              tenantName={me.tenant.name}
              userName={me.user.name}
              role={me.user.role}
              onNavigate={() => setDrawerOpen(false)}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
