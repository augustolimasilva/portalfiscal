import { GestaoDashboard } from '@/components/gestao/gestao-dashboard';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function GestaoPage() {
  const me = await requireTenantOwnerPage();
  return <GestaoDashboard me={me} />;
}
