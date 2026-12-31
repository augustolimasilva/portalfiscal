import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { AppShell } from '@/components/app/app-shell';
import { requireTenantSession } from '@/lib/api/server';
import { ownerBlockedRedirectPath } from '@/lib/auth/redirect';

export const dynamic = 'force-dynamic';

export default async function AppGroupLayout({
  children,
}: {
  children: ReactNode;
}) {
  const me = await requireTenantSession();
  const pathname = (await headers()).get('x-pathname') ?? '/app';
  const blockedRedirect = ownerBlockedRedirectPath(me, pathname);
  if (blockedRedirect) {
    redirect(blockedRedirect);
  }
  return <AppShell me={me}>{children}</AppShell>;
}
