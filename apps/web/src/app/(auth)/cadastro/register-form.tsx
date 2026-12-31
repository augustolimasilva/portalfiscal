'use client';

import { registerTenantRequestSchema } from '@saas-fiscal/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { tenantAuthApi } from '@/lib/api/auth';
import { digitsOnly, formatCnpj } from '@/lib/format';

export function RegisterForm() {
  const router = useRouter();
  const [officeName, setOfficeName] = useState('');
  const [cnpjDisplay, setCnpjDisplay] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [crcNumber, setCrcNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const parsed = registerTenantRequestSchema.safeParse({
      officeName,
      cnpj: digitsOnly(cnpjDisplay),
      ownerName,
      crcNumber: crcNumber.trim() || undefined,
      email,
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
      await tenantAuthApi.register(parsed.data);
      router.replace('/app/gestao');
      router.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Criar escritório</h1>
        <p className="text-sm text-text2">
          Cadastro com período de teste de 14 dias. Você será o{' '}
          <span className="text-text">Dono</span> do escritório.
        </p>
      </div>
      <AuthErrorBanner error={error} />
      <FormField
        label="Nome do escritório"
        htmlFor="officeName"
        error={fieldErrors.officeName}
      >
        <TextInput
          id="officeName"
          value={officeName}
          disabled={loading}
          onChange={(event) => setOfficeName(event.target.value)}
          required
        />
      </FormField>
      <FormField
        label="CNPJ"
        htmlFor="cnpj"
        error={fieldErrors.cnpj}
        hint="14 dígitos numéricos"
      >
        <TextInput
          id="cnpj"
          mono
          inputMode="numeric"
          value={cnpjDisplay}
          disabled={loading}
          onChange={(event) => setCnpjDisplay(formatCnpj(event.target.value))}
          placeholder="00.000.000/0000-00"
          required
        />
      </FormField>
      <FormField
        label="Nome do responsável"
        htmlFor="ownerName"
        error={fieldErrors.ownerName}
      >
        <TextInput
          id="ownerName"
          value={ownerName}
          disabled={loading}
          onChange={(event) => setOwnerName(event.target.value)}
          required
        />
      </FormField>
      <FormField
        label="CRC (opcional)"
        htmlFor="crcNumber"
        error={fieldErrors.crcNumber}
      >
        <TextInput
          id="crcNumber"
          mono
          value={crcNumber}
          disabled={loading}
          onChange={(event) => setCrcNumber(event.target.value)}
        />
      </FormField>
      <FormField label="E-mail" htmlFor="email" error={fieldErrors.email}>
        <TextInput
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          disabled={loading}
          onChange={(event) => setEmail(event.target.value)}
          required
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
        {loading ? 'Criando…' : 'Criar conta e entrar'}
      </Button>
      <p className="text-center text-sm text-text2">
        Já tem conta?{' '}
        <Link
          href="/login"
          className="inline-flex min-h-touch items-center px-1 font-semibold text-emerald hover:underline"
        >
          Fazer login
        </Link>
      </p>
    </form>
  );
}
