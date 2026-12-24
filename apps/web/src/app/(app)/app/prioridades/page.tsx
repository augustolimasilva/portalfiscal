import { ParetoView } from '@/components/pareto/pareto-view';
import { requireTenantSession } from '@/lib/api/server';

type PrioridadesPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function PrioridadesPage({
  searchParams,
}: PrioridadesPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <ParetoView
      me={me}
      initialCompetence={firstParam(params.competence)}
      initialClientId={firstParam(params.clientId)}
    />
  );
}
