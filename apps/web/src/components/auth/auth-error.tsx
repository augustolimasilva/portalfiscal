import { isApiError } from '@/lib/api/types';

export function AuthErrorBanner({ error }: { error: unknown }) {
  if (!error) {
    return null;
  }

  if (isApiError(error)) {
    return (
      <div
        role="alert"
        className="rounded-md border border-[color:var(--red)] bg-[color:var(--red-soft)] px-3 py-2 text-sm text-text"
      >
        <p className="font-medium">{error.message}</p>
        {error.correlationId ? (
          <details className="mt-2 text-xs text-text3">
            <summary className="cursor-pointer select-none list-outside marker:text-text3">
              Código de suporte
            </summary>
            <p className="mt-1 break-all font-mono tabular-nums">{error.correlationId}</p>
          </details>
        ) : null}
      </div>
    );
  }

  if (error instanceof Error) {
    return (
      <div
        role="alert"
        className="rounded-md border border-[color:var(--red)] bg-[color:var(--red-soft)] px-3 py-2 text-sm text-text"
      >
        {error.message}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="rounded-md border border-[color:var(--red)] bg-[color:var(--red-soft)] px-3 py-2 text-sm text-text"
    >
      Não foi possível concluir a operação.
    </div>
  );
}
