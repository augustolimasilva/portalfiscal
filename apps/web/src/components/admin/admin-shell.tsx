'use client';

import {
  CRC_DISCLAIMER,
  startImpersonationRequestSchema,
} from '@saas-fiscal/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';

import { ThemeToggle } from '@/components/app/theme-toggle';
import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { impersonationApi, platformAuthApi } from '@/lib/api/auth';
import type {
  PlatformMeResponse,
  StartImpersonationResponse,
} from '@/lib/api/types';

type AdminShellProps = {
  me: PlatformMeResponse;
  children?: ReactNode;
};

export function AdminShell({ me, children }: AdminShellProps) {
  const router = useRouter();
  const [tenantId, setTenantId] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [started, setStarted] = useState<StartImpersonationResponse | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function logout() {
    setLoggingOut(true);
    try {
      await platformAuthApi.logout();
    } catch {
      // segue para login
    } finally {
      router.replace('/admin-login');
      router.refresh();
    }
  }

  async function onStartImpersonation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStarted(null);
    setFieldErrors({});

    const uuidOk =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        tenantId.trim(),
      );
    if (!uuidOk) {
      setFieldErrors({ tenantId: 'Informe um UUID válido do escritório' });
      return;
    }

    const parsed = startImpersonationRequestSchema.safeParse({
      reason: reason.trim(),
      mode: 'READ_ONLY',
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
      const result = await impersonationApi.start(tenantId.trim(), parsed.data);
      setStarted(result);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  const canImpersonate =
    me.user.role === 'PLATFORM_SUPER_ADMIN' ||
    me.user.role === 'PLATFORM_SUPPORT';

  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="border-b border-border bg-bg2">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="min-w-0 space-y-1">
            <span className="inline-flex items-center rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2 py-0.5 text-[11px] font-bold tracking-wide text-indigo uppercase">
              Plataforma Interna
            </span>
            <p className="truncate text-sm font-semibold text-text">
              {me.user.name} · {me.user.role}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button
              type="button"
              variant="ghost"
              disabled={loggingOut}
              onClick={() => void logout()}
            >
              {loggingOut ? 'Saindo…' : 'Sair'}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6">
        {children}

        {canImpersonate ? (
          <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-text">
                Impersonação auditada
              </h2>
              <p className="text-sm text-text2">
                Inicia sessão READ_ONLY de 30 minutos no escritório informado.
                A listagem completa de tenants chega em sprint futura — use o UUID.
              </p>
            </div>
            <AuthErrorBanner error={error} />
            <form onSubmit={onStartImpersonation} className="space-y-4">
              <FormField
                label="Tenant ID (UUID)"
                htmlFor="tenantId"
                error={fieldErrors.tenantId}
              >
                <TextInput
                  id="tenantId"
                  mono
                  value={tenantId}
                  disabled={loading}
                  onChange={(event) => setTenantId(event.target.value)}
                  placeholder="00000000-0000-0000-0000-000000000000"
                  required
                />
              </FormField>
              <FormField
                label="Motivo (mín. 10 caracteres)"
                htmlFor="reason"
                error={fieldErrors.reason}
              >
                <TextInput
                  id="reason"
                  value={reason}
                  disabled={loading}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Ticket #1042 - Erro lote NF-e matriz"
                  required
                />
              </FormField>
              <Button type="submit" disabled={loading}>
                {loading ? 'Iniciando…' : 'Iniciar impersonação'}
              </Button>
            </form>

            {started ? (
              <div className="space-y-3 rounded-md border border-amber bg-[color:var(--amber-soft)] p-3">
                <p className="text-sm text-text">
                  Sessão ativa em <strong>{started.tenantName}</strong> até{' '}
                  <span className="font-mono">
                    {new Date(started.expiresAt).toLocaleString('pt-BR')}
                  </span>
                  .
                </p>
                <Link
                  href="/app"
                  className="inline-flex min-h-touch items-center justify-center rounded-md bg-amber px-4 text-sm font-semibold text-bg"
                >
                  Abrir portal do escritório
                </Link>
              </div>
            ) : null}
          </section>
        ) : (
          <p className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-text2">
            Seu perfil ({me.user.role}) não pode iniciar impersonação.
          </p>
        )}
      </main>

      <footer className="border-t border-border px-4 py-4">
        <p className="mx-auto max-w-5xl text-xs leading-relaxed text-text3">
          {CRC_DISCLAIMER}
        </p>
      </footer>
    </div>
  );
}
