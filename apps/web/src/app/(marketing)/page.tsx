import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center gap-8 px-4 py-16 mobile:px-6 desktop:px-8">
      <p className="text-sm font-medium tracking-[0.2em] text-emerald uppercase">
        FiscoPulse
      </p>
      <h1 className="max-w-3xl text-4xl leading-tight font-semibold text-text tablet:text-5xl">
        Auditoria fiscal IBS/CBS com motor determinístico e isolamento
        multi-tenant.
      </h1>
      <p className="max-w-2xl text-base text-text2 tablet:text-lg">
        Fundação da Sprint 0: monorepo Turborepo, PostgreSQL RLS, Redis/BullMQ e
        MinIO prontos para as próximas sprints.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/login"
          className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md bg-emerald px-5 py-2.5 text-sm font-semibold text-bg"
        >
          Entrar no escritório
        </Link>
        <Link
          href="/validador"
          className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md border border-border2 px-5 py-2.5 text-sm font-semibold text-text"
        >
          Validador grátis
        </Link>
      </div>
      <p className="max-w-3xl text-xs leading-relaxed text-text3">
        {CRC_DISCLAIMER}
      </p>
    </main>
  );
}
