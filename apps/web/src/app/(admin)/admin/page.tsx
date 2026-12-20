import { AdminShell } from '@/components/admin/admin-shell';
import { requirePlatformSession } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

export default async function AdminHomePage() {
  const me = await requirePlatformSession();

  return (
    <AdminShell me={me}>
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold text-text">Backoffice</h1>
        <p className="max-w-2xl text-sm text-text2">
          Área mínima da Sprint 1 para sessão de plataforma, logout e início de
          impersonação auditada READ_ONLY.
        </p>
      </section>
    </AdminShell>
  );
}
