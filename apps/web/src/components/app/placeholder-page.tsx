type PlaceholderPageProps = {
  title: string;
  description: string;
};

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-3">
      <h1 className="text-2xl font-semibold text-text">{title}</h1>
      <p className="max-w-2xl text-sm leading-relaxed text-text2">{description}</p>
      <p className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-text3">
        Conteúdo operacional desta tela chega nas sprints seguintes. O shell,
        autenticação e RBAC da Sprint 1 já estão ativos.
      </p>
    </div>
  );
}
