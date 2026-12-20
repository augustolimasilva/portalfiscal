import { SessionRefresh } from './session-refresh';
import type { AuthRealm } from '@/lib/api/client';
import { sanitizeNextPath } from '@/lib/auth/safe-next';

type PageProps = {
  searchParams: Promise<{ realm?: string; next?: string }>;
};

export const dynamic = 'force-dynamic';

export default async function SessionRefreshPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const realm: AuthRealm = params.realm === 'platform' ? 'platform' : 'tenant';
  const nextPath = sanitizeNextPath(params.next, realm);

  return <SessionRefresh realm={realm} nextPath={nextPath} />;
}
