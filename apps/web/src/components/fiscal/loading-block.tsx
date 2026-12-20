export function LoadingBlock({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-border bg-surface2 px-4 py-8 text-center text-sm text-text2"
    >
      {label}
    </div>
  );
}

export function EmptyBlock({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border2 bg-surface2/50 px-4 py-8 text-center">
      <p className="text-sm font-medium text-text">{title}</p>
      <p className="mt-1 text-sm text-text3">{description}</p>
    </div>
  );
}
