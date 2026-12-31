import { PlanoView } from '@/components/plano/plano-view';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function PlanoPage() {
  const me = await requireTenantOwnerPage();
  return <PlanoView me={me} />;
}
