import { PlaceholderPage } from '@/components/app/placeholder-page';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function PlanoPage() {
  await requireTenantOwnerPage();
  return (
    <PlaceholderPage
      title="Plano e billing"
      description="Assinatura Asaas, cotas de CNPJs/XMLs/IA e faturas do escritório."
    />
  );
}
