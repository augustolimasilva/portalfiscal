import { ApuracaoView } from '@/components/apuracao/apuracao-view';
import { requireTenantSession } from '@/lib/api/server';

type ApuracaoPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function ApuracaoPage({ searchParams }: ApuracaoPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <ApuracaoView
      me={me}
      initialCompetence={firstParam(params.competence)}
      initialClientId={firstParam(params.clientId)}
    />
  );
}
