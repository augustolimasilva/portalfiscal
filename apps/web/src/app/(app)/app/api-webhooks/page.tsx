import { PlaceholderPage } from '@/components/app/placeholder-page';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function ApiWebhooksPage() {
  await requireTenantOwnerPage();
  return (
    <PlaceholderPage
      title="API Keys e Webhooks"
      description="Gestão de chaves públicas, endpoints HMAC e logs de entrega."
    />
  );
}
