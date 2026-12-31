import { ApiKeysView } from '@/components/api-webhooks/api-keys-view';
import { requireTenantOwnerPage } from '@/lib/api/server';

export default async function ApiWebhooksPage() {
  const me = await requireTenantOwnerPage();
  return <ApiKeysView me={me} />;
}
