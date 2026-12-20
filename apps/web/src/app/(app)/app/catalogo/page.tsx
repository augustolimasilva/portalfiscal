import { CatalogoView } from '@/components/catalogo/catalogo-view';
import { requireTenantSession } from '@/lib/api/server';

type CatalogoPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function CatalogoPage({ searchParams }: CatalogoPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <CatalogoView me={me} initialClientId={firstParam(params.clientId)} />
  );
}
