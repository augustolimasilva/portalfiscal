import { RefreshClient } from '@/app/auth/refresh/refresh-client';
import { sanitizeNextPath } from '@/lib/auth/safe-next';

type PageProps = {
  searchParams: Promise<{ next?: string }>;
};

export const dynamic = 'force-dynamic';

export default async function PlatformAuthRefreshPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next, 'platform');
  return <RefreshClient realm="platform" nextPath={nextPath} />;
}
