import { RefreshClient } from './refresh-client';
import { sanitizeNextPath } from '@/lib/auth/safe-next';

type PageProps = {
  searchParams: Promise<{ next?: string }>;
};

export const dynamic = 'force-dynamic';

export default async function TenantAuthRefreshPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next, 'tenant');
  return <RefreshClient realm="tenant" nextPath={nextPath} />;
}
