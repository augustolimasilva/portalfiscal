type ReadOnlyNoticeProps = {
  visible: boolean;
  className?: string;
};

export function ReadOnlyNotice({
  visible,
  className = '',
}: ReadOnlyNoticeProps) {
  if (!visible) return null;
  return (
    <div
      role="status"
      data-testid="read-only-notice"
      className={[
        'rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-2 text-sm text-amber',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      Sessão de impersonação em modo <strong>somente leitura</strong>. Ações de
      escrita (upload, alteração de status e atribuições) estão desabilitadas.
    </div>
  );
}
