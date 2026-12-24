import { redirect } from 'next/navigation';

type ParetoRedirectPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

/** Alias legado: /app/pareto → /app/prioridades. */
export default async function ParetoRedirectPage({
  searchParams,
}: ParetoRedirectPageProps) {
  const params = searchParams ? await searchParams : {};
  const qs = new URLSearchParams();
  const competence = firstParam(params.competence);
  const clientId = firstParam(params.clientId);
  if (competence) qs.set('competence', competence);
  if (clientId) qs.set('clientId', clientId);
  const q = qs.toString();
  redirect(q ? `/app/prioridades?${q}` : '/app/prioridades');
}
