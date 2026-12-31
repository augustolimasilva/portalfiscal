'use client';

import { loginTenantRequestSchema, verify2faRequestSchema } from '@saas-fiscal/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { TotpInput } from '@/components/auth/totp-input';
import { Button } from '@/components/ui/button';
import { tenantAuthApi } from '@/lib/api/auth';
import { isApiError, type TenantOption } from '@/lib/api/types';
import { appHomeForRole } from '@/lib/auth/redirect';

type Step = 'credentials' | 'tenant' | 'totp';

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantSlug, setTenantSlug] = useState<string | undefined>();
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [challengeToken, setChallengeToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  async function finishSession() {
    const me = await tenantAuthApi.me();
    router.replace(appHomeForRole(me.user.role));
    router.refresh();
  }

  async function submitCredentials(selectedSlug?: string) {
    setError(null);
    setFieldErrors({});

    const parsed = loginTenantRequestSchema.safeParse({
      email,
      password,
      tenantSlug: selectedSlug,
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
      const result = await tenantAuthApi.login(parsed.data);
      if (result.requires2fa) {
        setChallengeToken(result.challengeToken);
        setStep('totp');
        return;
      }
      await finishSession();
    } catch (err) {
      if (
        isApiError(err) &&
        err.code === 'AUTH_TENANT_SELECTION_REQUIRED' &&
        err.status === 409
      ) {
        const details = err.details as { tenants?: TenantOption[] } | undefined;
        const options = details?.tenants ?? [];
        setTenants(options);
        setStep('tenant');
        setError(null);
        return;
      }
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  async function onCredentialsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitCredentials(tenantSlug);
  }

  async function onTenantSelect(slug: string) {
    setTenantSlug(slug);
    await submitCredentials(slug);
  }

  async function onTotpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const parsed = verify2faRequestSchema.safeParse({
      challengeToken,
      code: totpCode,
    });
    if (!parsed.success) {
      setFieldErrors({ code: 'Informe o código de 6 dígitos' });
      return;
    }

    setLoading(true);
    try {
      await tenantAuthApi.verify2fa(parsed.data);
      await finishSession();
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  if (step === 'totp') {
    return (
      <form onSubmit={onTotpSubmit} className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Verificação 2FA</h1>
          <p className="text-sm text-text2">
            Digite o código de 6 dígitos do seu autenticador.
          </p>
        </div>
        <AuthErrorBanner error={error} />
        <FormField label="Código TOTP" htmlFor="totp" error={fieldErrors.code}>
          <TotpInput
            id="totp"
            value={totpCode}
            onChange={setTotpCode}
            disabled={loading}
            autoFocus
          />
        </FormField>
        <Button type="submit" fullWidth disabled={loading || totpCode.length !== 6}>
          {loading ? 'Validando…' : 'Confirmar e entrar'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          fullWidth
          disabled={loading}
          onClick={() => {
            setStep('credentials');
            setTotpCode('');
            setChallengeToken('');
            setError(null);
          }}
        >
          Voltar
        </Button>
      </form>
    );
  }

  if (step === 'tenant') {
    return (
      <div className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Selecione o escritório</h1>
          <p className="text-sm text-text2">
            Este e-mail está vinculado a mais de um escritório. Escolha qual deseja
            acessar.
          </p>
        </div>
        <div
          role="status"
          className="rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-3 py-2 text-sm text-text"
        >
          Este e-mail está vinculado a mais de um escritório. Selecione qual
          deseja acessar para continuar.
        </div>
        <AuthErrorBanner error={error} />
        <ul className="space-y-2">
          {tenants.map((tenant) => (
            <li key={tenant.tenantId}>
              <button
                type="button"
                disabled={loading}
                onClick={() => void onTenantSelect(tenant.slug)}
                className="flex min-h-touch w-full flex-col items-start rounded-md border border-border bg-surface2 px-3 py-3 text-left transition hover:border-border2 hover:bg-surface3 disabled:opacity-60"
              >
                <span className="text-sm font-semibold text-text">{tenant.name}</span>
                <span className="font-mono text-xs text-text3">{tenant.slug}</span>
              </button>
            </li>
          ))}
        </ul>
        <Button
          type="button"
          variant="ghost"
          fullWidth
          disabled={loading}
          onClick={() => {
            setStep('credentials');
            setTenantSlug(undefined);
            setTenants([]);
            setError(null);
          }}
        >
          Voltar
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onCredentialsSubmit} className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Login do escritório</h1>
        <p className="text-sm text-text2">
          Acesse com o e-mail e a senha do seu usuário de escritório.
        </p>
      </div>
      <AuthErrorBanner error={error} />
      <FormField label="E-mail" htmlFor="email" error={fieldErrors.email}>
        <TextInput
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          disabled={loading}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </FormField>
      <FormField label="Senha" htmlFor="password" error={fieldErrors.password}>
        <TextInput
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          disabled={loading}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </FormField>
      <Button type="submit" fullWidth disabled={loading}>
        {loading ? 'Entrando…' : 'Entrar'}
      </Button>
      <p className="text-center text-sm text-text2">
        Ainda não tem escritório?{' '}
        <Link
          href="/cadastro"
          className="inline-flex min-h-touch items-center px-1 font-semibold text-emerald hover:underline"
        >
          Criar conta
        </Link>
      </p>
    </form>
  );
}
