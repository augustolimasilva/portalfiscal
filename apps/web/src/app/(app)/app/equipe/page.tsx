import { PlaceholderPage } from '@/components/app/placeholder-page';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function EquipePage() {
  await requireTenantOwnerPage();
  return (
    <PlaceholderPage
      title="Equipe e convites"
      description="Convites de 48h, perfis RBAC e fila aberta — exclusivo do TENANT_OWNER."
    />
  );
}
