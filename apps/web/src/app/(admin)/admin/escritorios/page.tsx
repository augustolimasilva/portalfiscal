import { AdminEscritoriosView } from '@/components/admin/admin-escritorios-view';
import { requirePlatformSession } from '@/lib/api/server';

export default async function AdminEscritoriosPage() {
  const me = await requirePlatformSession();
  return <AdminEscritoriosView me={me} />;
}
