import { redirect } from 'next/navigation';

import { AdminEstabelecimentosView } from '@/components/admin/admin-estabelecimentos-view';
import { requirePlatformSession } from '@/lib/api/server';
import { canAccessRf24 } from '@/lib/admin-nav';

export default async function AdminEstabelecimentosPage() {
  const me = await requirePlatformSession();
  if (!canAccessRf24(me.user.role)) {
    redirect('/admin');
  }
  return <AdminEstabelecimentosView me={me} />;
}
