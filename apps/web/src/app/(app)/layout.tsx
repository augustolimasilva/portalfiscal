import type { ReactNode } from 'react';

import { AppShell } from '@/components/app/app-shell';
import { requireTenantSession } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

export default async function AppGroupLayout({
  children,
}: {
  children: ReactNode;
}) {
  const me = await requireTenantSession();
  return <AppShell me={me}>{children}</AppShell>;
}
