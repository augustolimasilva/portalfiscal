'use client';

import Link from 'next/link';

import type { AuthMeResponse } from '@/lib/api/types';
import { resolveTenantAccessBanner } from '@/lib/billing-ui';

type TenantAccessBannerProps = {
  me: AuthMeResponse;
  /** Esconde o CTA quando já estamos em /app/plano. */
  hideCta?: boolean;
  /** Dados extras do billing (ex.: período cancelado / pagamento na suspensão). */
  billingHints?: {
    trialEndsAt?: string | null;
    subscriptionStatus?: string | null;
    currentPeriodEnd?: string | null;
  };
};

export function TenantAccessBanner({
  me,
  hideCta = false,
  billingHints,
}: TenantAccessBannerProps) {
  if (me.impersonation) return null;

  const access = me.tenant.accessLevel ?? 'FULL';
  if (access === 'FULL' && me.tenant.status !== 'CANCELED') {
    return null;
  }

  const trialEndsAt =
    billingHints?.trialEndsAt ??
    (me.tenant.status === 'TRIAL' && access === 'READ_ONLY'
      ? new Date(0).toISOString()
      : null);

  const currentPeriodEnd =
    billingHints?.currentPeriodEnd ??
    (me.tenant.status === 'CANCELED' && access === 'BLOCKED'
      ? new Date(0).toISOString()
      : me.tenant.status === 'CANCELED' && access === 'FULL'
        ? new Date(Date.now() + 86400000).toISOString()
        : null);

  const resolved = resolveTenantAccessBanner({
    tenantStatus: me.tenant.status,
    trialEndsAt,
    subscriptionStatus: billingHints?.subscriptionStatus,
    currentPeriodEnd,
  });

  if (!resolved) return null;

  const tone =
    resolved.kind === 'SUSPENDED' ||
    resolved.kind === 'SUSPENDED_PAID' ||
    resolved.kind === 'CANCELED_ENDED'
      ? 'border-[color:var(--red)] bg-[color:var(--red-soft)]'
      : 'border-amber bg-[color:var(--amber-soft)]';

  return (
    <div
      role="status"
      data-testid="tenant-access-banner"
      data-banner-kind={resolved.kind}
      className={`flex flex-col gap-3 rounded-md border px-3 py-3 text-sm text-text sm:flex-row sm:items-center sm:justify-between ${tone}`}
    >
      <p className="min-w-0 leading-relaxed">{resolved.message}</p>
      {!hideCta && resolved.cta && me.user.role === 'TENANT_OWNER' ? (
        <Link
          href="/app/plano"
          className="inline-flex min-h-touch shrink-0 items-center justify-center rounded-md bg-amber px-4 text-sm font-semibold text-bg"
        >
          {resolved.cta}
        </Link>
      ) : null}
    </div>
  );
}
