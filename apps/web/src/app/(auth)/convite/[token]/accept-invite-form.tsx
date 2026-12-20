'use client';

import { acceptInviteRequestSchema } from '@saas-fiscal/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { tenantAuthApi } from '@/lib/api/auth';
import { isApiError } from '@/lib/api/types';
import { appHomeForRole } from '@/lib/auth/redirect';

export function AcceptInviteForm({ token }: { token: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [terminal, setTerminal] = useState<'invalid' | 'expired' | null>(null);
  const tokenLooksInvalid = token.trim().length < 20;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setTerminal(null);

    const parsed = acceptInviteRequestSchema.safeParse({
      token,
      name: name.trim() || undefined,
      password,
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && !next[key]) {
          next[key] = issue.message;
        }
      }
      setFieldErrors(next);
      return;
    }

    setLoading(true);
    try {
      await tenantAuthApi.acceptInvite(parsed.data);
      const me = await tenantAuthApi.me();
      router.replace(appHomeForRole(me.user.role));
      router.refresh();
    } catch (err) {
      if (isApiError(err)) {
        if (err.code === 'AUTH_INVITE_EXPIRED') {
          setTerminal('expired');
        } else if (err.code === 'AUTH_INVITE_INVALID') {
          setTerminal('invalid');
        }
      }
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  if (tokenLooksInvalid || terminal === 'invalid') {
    return (
      <div className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Convite inválido</h1>
          <p className="text-sm text-text2">
            O link do convite está incompleto, inválido ou já foi utilizado.
            Solicite um novo convite ao administrador do escritório.
          </p>
        </div>
        <AuthErrorBanner error={error} />
        <Link
          href="/login"
          className="inline-flex min-h-touch w-full items-center justify-center rounded-md bg-emerald px-4 text-sm font-semibold text-bg"
        >
          Ir para o login
        </Link>
      </div>
    );
  }

  if (terminal === 'expired') {
    return (
      <div className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Convite expirado</h1>
          <p className="text-sm text-text2">
            Este convite ultrapassou o prazo de 48 horas. Peça um novo convite ao
            administrador do escritório.
          </p>
        </div>
        <AuthErrorBanner error={error} />
        <Link
          href="/login"
          className="inline-flex min-h-touch w-full items-center justify-center rounded-md bg-emerald px-4 text-sm font-semibold text-bg"
        >
          Ir para o login
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Aceitar convite</h1>
        <p className="text-sm text-text2">
          Defina sua senha para ativar o acesso ao escritório. Convites expiram em 48h.
        </p>
      </div>
      <AuthErrorBanner error={error} />
      {fieldErrors.token ? (
        <div
          role="alert"
          className="rounded-md border border-[color:var(--red)] bg-[color:var(--red-soft)] px-3 py-2 text-sm text-text"
        >
          O link do convite está incompleto ou inválido. Peça um novo convite ao
          administrador do escritório.
        </div>
      ) : null}
      <FormField label="Nome (opcional)" htmlFor="name" error={fieldErrors.name}>
        <TextInput
          id="name"
          value={name}
          disabled={loading}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <FormField
        label="Senha"
        htmlFor="password"
        error={fieldErrors.password}
        hint="Mínimo de 10 caracteres"
      >
        <TextInput
          id="password"
          type="password"
          autoComplete="new-password"
          value={password}
          disabled={loading}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </FormField>
      <Button type="submit" fullWidth disabled={loading}>
        {loading ? 'Ativando…' : 'Ativar acesso'}
      </Button>
    </form>
  );
}
