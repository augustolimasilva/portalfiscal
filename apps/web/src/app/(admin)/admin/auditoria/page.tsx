import { redirect } from 'next/navigation';

import { AdminAuditoriaView } from '@/components/admin/admin-auditoria-view';
import { requirePlatformSession } from '@/lib/api/server';
import { canAccessAudit } from '@/lib/admin-nav';

export default async function AdminAuditoriaPage() {
  const me = await requirePlatformSession();
  if (!canAccessAudit(me.user.role)) {
    redirect('/admin');
  }
  return <AdminAuditoriaView />;
}
