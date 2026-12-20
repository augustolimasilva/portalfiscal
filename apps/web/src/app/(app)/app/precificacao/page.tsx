import { PrecificacaoView } from '@/components/precificacao/precificacao-view';
import { requireTenantSession } from '@/lib/api/server';

type PrecificacaoPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function PrecificacaoPage({
  searchParams,
}: PrecificacaoPageProps) {
  const me = await requireTenantSession();
  const params = searchParams ? await searchParams : {};

  return (
    <PrecificacaoView
      me={me}
      initialClientId={firstParam(params.clientId)}
    />
  );
}
