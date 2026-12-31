import type { ReactNode } from 'react';

import { AdminShell } from '@/components/admin/admin-shell';
import { requirePlatformSession } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

export default async function AdminGroupLayout({
  children,
}: {
  children: ReactNode;
}) {
  const me = await requirePlatformSession();
  return <AdminShell me={me}>{children}</AdminShell>;
}
