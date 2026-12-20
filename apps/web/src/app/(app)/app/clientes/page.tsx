import { ClientesView } from '@/components/clientes/clientes-view';
import { requireTenantSession } from '@/lib/api/server';

type ClientesPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function ClientesPage({ searchParams }: ClientesPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};
  const competence = firstParam(params.competence);

  return <ClientesView me={me} initialCompetence={competence} />;
}
