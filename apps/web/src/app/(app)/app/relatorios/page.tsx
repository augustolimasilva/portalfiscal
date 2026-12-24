import { RelatoriosView } from '@/components/relatorios/relatorios-view';
import { requireTenantSession } from '@/lib/api/server';

type RelatoriosPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function RelatoriosPage({
  searchParams,
}: RelatoriosPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <RelatoriosView
      me={me}
      initialCompetence={firstParam(params.competence)}
      initialClientId={firstParam(params.clientId)}
    />
  );
}
