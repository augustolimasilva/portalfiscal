'use client';

import {
  loginPlatformRequestSchema,
  verify2faRequestSchema,
} from '@saas-fiscal/shared';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { QrCode } from '@/components/auth/qr-code';
import { TotpInput } from '@/components/auth/totp-input';
import { Button } from '@/components/ui/button';
import { platformAuthApi } from '@/lib/api/auth';

type Step = 'credentials' | 'setup' | 'totp';

export function AdminLoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  async function onCredentialsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const parsed = loginPlatformRequestSchema.safeParse({ email, password });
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
      const result = await platformAuthApi.login(parsed.data);
      if (result.requires2faSetup) {
        const setup = await platformAuthApi.setup2fa({
          challengeToken: result.challengeToken,
        });
        setOtpauthUrl(setup.otpauthUrl);
        setSecret(setup.secret);
        setChallengeToken(setup.challengeToken);
        setStep('setup');
        return;
      }
      setChallengeToken(result.challengeToken);
      setStep('totp');
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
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
      await platformAuthApi.verify2fa(parsed.data);
      router.replace('/admin');
      router.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  if (step === 'setup') {
    return (
      <form onSubmit={onTotpSubmit} className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Configurar 2FA TOTP</h1>
          <p className="text-sm text-text2">
            Escaneie o QR Code ou digite o segredo manual no autenticador. Em
            seguida confirme com o código de 6 dígitos.
          </p>
        </div>
        <AuthErrorBanner error={error} />
        <div className="flex flex-col items-center gap-3 rounded-md border border-border bg-surface2 p-4">
          {otpauthUrl ? <QrCode value={otpauthUrl} /> : null}
          <div className="w-full space-y-1 text-center">
            <p className="text-xs uppercase tracking-wide text-text3">
              Segredo manual
            </p>
            <p className="break-all font-mono text-sm text-text">{secret}</p>
          </div>
        </div>
        <FormField label="Código TOTP" htmlFor="totp-setup" error={fieldErrors.code}>
          <TotpInput
            id="totp-setup"
            value={totpCode}
            onChange={setTotpCode}
            disabled={loading}
            autoFocus
          />
        </FormField>
        <Button type="submit" fullWidth disabled={loading || totpCode.length !== 6}>
          {loading ? 'Ativando…' : 'Confirmar e entrar no backoffice'}
        </Button>
      </form>
    );
  }

  if (step === 'totp') {
    return (
      <form onSubmit={onTotpSubmit} className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Verificação 2FA</h1>
          <p className="text-sm text-text2">
            2FA TOTP é obrigatório para acessar o backoffice da plataforma.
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
          {loading ? 'Validando…' : 'Entrar no backoffice'}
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

  return (
    <form onSubmit={onCredentialsSubmit} className="space-y-5">
      <div className="space-y-3">
        <span className="inline-flex items-center rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2.5 py-1 text-xs font-semibold tracking-wide text-indigo uppercase">
          Acesso Interno da Plataforma
        </span>
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-text">Admin Login</h1>
          <p className="text-sm text-text2">
            Autenticação isolada de <span className="text-text">platform_users</span>{' '}
            com 2FA TOTP obrigatório.
          </p>
        </div>
      </div>
      <AuthErrorBanner error={error} />
      <FormField label="E-mail" htmlFor="email" error={fieldErrors.email}>
        <TextInput
          id="email"
          type="email"
          autoComplete="username"
          value={email}
          disabled={loading}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </FormField>
      <FormField label="Senha" htmlFor="password" error={fieldErrors.password}>
        <TextInput
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          disabled={loading}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </FormField>
      <Button type="submit" fullWidth disabled={loading}>
        {loading ? 'Continuando…' : 'Continuar'}
      </Button>
    </form>
  );
}
