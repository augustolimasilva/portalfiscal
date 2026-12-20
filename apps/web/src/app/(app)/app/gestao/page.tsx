import { PlaceholderPage } from '@/components/app/placeholder-page';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function GestaoPage() {
  await requireTenantOwnerPage();
  return (
    <PlaceholderPage
      title="Visão gerencial"
      description="KPIs da carteira, SLA por analista e atribuições do dono do escritório."
    />
  );
}
