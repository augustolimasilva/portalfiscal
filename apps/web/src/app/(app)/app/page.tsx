import { redirect } from 'next/navigation';

import { requireTenantSession } from '@/lib/api/server';
import { appHomeForRole } from '@/lib/auth/redirect';

export default async function AppIndexPage() {
  const me = await requireTenantSession();
  redirect(appHomeForRole(me.user.role));
}
