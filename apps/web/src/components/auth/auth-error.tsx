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
        <p className="mt-1 font-mono text-xs text-text3">
          {error.code} · {error.correlationId}
        </p>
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
