import { SimplesView } from '@/components/simples/simples-view';
import { requireTenantSession } from '@/lib/api/server';

type SimplesPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function SimplesPage({ searchParams }: SimplesPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <SimplesView me={me} initialClientId={firstParam(params.clientId)} />
  );
}
