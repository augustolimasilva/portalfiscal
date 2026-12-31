'use client';

import {
  checkoutBillingRequestSchema,
  ErrorCodes,
  type BillingType,
} from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { TenantAccessBanner } from '@/components/app/tenant-access-banner';
import { AuthErrorBanner } from '@/components/auth/auth-error';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { billingApi, type TenantBillingResponse } from '@/lib/api/billing';
import { queryKeys } from '@/lib/api/query-keys';
import { isApiError, type AuthMeResponse } from '@/lib/api/types';
import {
  billingTypeLabel,
  CHECKOUT_IN_PROGRESS_MESSAGE,
  formatCentsBrl,
  IMPERSONATION_BILLING_MESSAGE,
  invoiceStatusLabel,
  isTrialExpired,
  quotaLevel,
  quotaMessage,
  subscriptionStatusLabel,
  tenantStatusLabel,
  type QuotaKind,
} from '@/lib/billing-ui';
import { formatIsoDate } from '@/lib/format';

type PlanoViewProps = {
  me: AuthMeResponse;
};

const BILLING_TYPES: BillingType[] = ['PIX', 'BOLETO', 'CREDIT_CARD'];

function QuotaBar({
  label,
  kind,
  used,
  max,
}: {
  label: string;
  kind: QuotaKind;
  used: number;
  max: number;
}) {
  const level = quotaLevel(used, max);
  const ratio = max > 0 ? Math.min(used / max, 1.25) : used > 0 ? 1.25 : 0;
  const widthPct = Math.min(100, Math.round(ratio * 100));
  const barColor =
    level === 'ok'
      ? 'bg-emerald'
      : level === 'warn'
        ? 'bg-amber'
        : 'bg-[color:var(--red)]';
  const message = quotaMessage(kind, used, max);

  return (
    <div
      className="space-y-2 rounded-lg border border-border bg-surface2 p-3"
      data-quota-level={level}
      data-testid={`quota-${kind}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-text">{label}</p>
        <p className="font-mono text-sm tabular-nums text-text2">
          {used} / {max}
        </p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface3">
        <div
          className={`h-full rounded-full transition-all ${barColor}`}
          style={{ width: `${widthPct}%` }}
          role="progressbar"
          aria-valuenow={used}
          aria-valuemin={0}
          aria-valuemax={max}
        />
      </div>
      {message ? (
        <p
          className={`text-xs ${level === 'warn' ? 'text-amber' : 'text-[color:var(--red)]'}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function PlanoView({ me }: PlanoViewProps) {
  const queryClient = useQueryClient();
  const [selectedPlanCode, setSelectedPlanCode] = useState<string | null>(null);
  const [billingType, setBillingType] = useState<BillingType>('PIX');
  const [checkoutError, setCheckoutError] = useState<unknown>(null);

  const impersonating = Boolean(me.impersonation);

  const billingQuery = useQuery({
    queryKey: queryKeys.billing(me.tenant.id),
    queryFn: ({ signal }) => billingApi.get(signal),
    enabled: !impersonating,
  });

  const checkoutMutation = useMutation({
    mutationFn: billingApi.checkout,
    onSuccess: (result) => {
      setCheckoutError(null);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.billing(me.tenant.id),
      });
      if (result.invoiceUrl) {
        window.open(result.invoiceUrl, '_blank', 'noopener,noreferrer');
      }
    },
    onError: (error) => {
      if (
        isApiError(error) &&
        error.code === ErrorCodes.CHECKOUT_IN_PROGRESS
      ) {
        setCheckoutError({
          ...error,
          message: CHECKOUT_IN_PROGRESS_MESSAGE,
        });
        return;
      }
      setCheckoutError(error);
    },
  });

  if (impersonating) {
    return (
      <div className="space-y-4" data-testid="plano-impersonation-blocked">
        <h1 className="text-2xl font-semibold text-text">Plano e assinatura</h1>
        <div
          role="status"
          className="rounded-md border border-amber bg-[color:var(--amber-soft)] px-3 py-3 text-sm text-text"
        >
          {IMPERSONATION_BILLING_MESSAGE}
        </div>
      </div>
    );
  }

  if (billingQuery.isLoading) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-text">Plano e assinatura</h1>
        <LoadingBlock label="Carregando plano…" />
      </div>
    );
  }

  if (billingQuery.isError || !billingQuery.data) {
    const message = isApiError(billingQuery.error)
      ? billingQuery.error.code === 'IMPERSONATION_READ_ONLY'
        ? IMPERSONATION_BILLING_MESSAGE
        : billingQuery.error.message
      : 'Não foi possível carregar as informações. Tente novamente.';

    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-text">Plano e assinatura</h1>
        <div
          role="alert"
          className="space-y-3 rounded-md border border-[color:var(--red)] bg-[color:var(--red-soft)] px-3 py-3 text-sm"
        >
          <p>{message}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void billingQuery.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  }

  const data = billingQuery.data;
  const trialExpired = isTrialExpired(data.tenantStatus, data.trialEndsAt);
  const planCode = selectedPlanCode ?? data.plan.code;

  return (
    <div className="mx-auto max-w-5xl space-y-6" data-testid="plano-view">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Plano e assinatura</h1>
        <p className="text-sm text-text2">
          Assinatura, cotas efetivas e faturas do escritório.
        </p>
      </div>

      <TenantAccessBanner
        me={{
          ...me,
          tenant: {
            ...me.tenant,
            status: data.tenantStatus,
            accessLevel:
              data.tenantStatus === 'SUSPENDED' ||
              (data.tenantStatus === 'CANCELED' &&
                (!data.subscription?.currentPeriodEnd ||
                  new Date(data.subscription.currentPeriodEnd).getTime() <=
                    Date.now()))
                ? 'BLOCKED'
                : data.tenantStatus === 'PAST_DUE' || trialExpired
                  ? 'READ_ONLY'
                  : me.tenant.accessLevel,
          },
        }}
        hideCta
        billingHints={{
          trialEndsAt: data.trialEndsAt,
          subscriptionStatus: data.subscription?.status ?? null,
          currentPeriodEnd: data.subscription?.currentPeriodEnd ?? null,
        }}
      />

      <section className="grid gap-4 laptop:grid-cols-2">
        <article className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold text-text">Plano atual</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-text2">Nome</dt>
              <dd className="font-medium text-text">{data.plan.name}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text2">Preço</dt>
              <dd className="font-mono tabular-nums text-text">
                {formatCentsBrl(data.plan.priceCents)}/mês
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text2">Status do escritório</dt>
              <dd className="text-text">
                {tenantStatusLabel(data.tenantStatus, { trialExpired })}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text2">Assinatura</dt>
              <dd className="text-text">
                {data.subscription
                  ? subscriptionStatusLabel(data.subscription.status)
                  : 'Sem assinatura'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-text2">Fim do período</dt>
              <dd className="font-mono tabular-nums text-text">
                {data.tenantStatus === 'TRIAL'
                  ? formatIsoDate(data.trialEndsAt)
                  : formatIsoDate(data.subscription?.currentPeriodEnd)}
              </dd>
            </div>
            {data.effectiveLimits.overridden ? (
              <p className="rounded-md border border-indigo bg-[color:var(--indigo-soft)] px-2 py-1 text-xs text-indigo">
                Limites efetivos com ajuste da plataforma.
              </p>
            ) : null}
          </dl>
        </article>

        <article className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <h2 className="text-lg font-semibold text-text">Consumo do mês</h2>
          <div className="space-y-3">
            <QuotaBar
              label="CNPJs"
              kind="clients"
              used={data.quotas.clientsUsed}
              max={data.quotas.clientsMax}
            />
            <QuotaBar
              label="XMLs do mês"
              kind="xmls"
              used={data.quotas.xmlsMonthUsed}
              max={data.quotas.xmlsMonthMax}
            />
            <QuotaBar
              label="Créditos de IA"
              kind="aiCredits"
              used={data.quotas.aiCreditsUsed}
              max={data.quotas.aiCreditsMax}
            />
          </div>
        </article>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-lg font-semibold text-text">Faturas</h2>
        {data.invoices.length === 0 ? (
          <EmptyBlock
            title="Nenhuma fatura emitida até agora."
            description="Quando houver cobrança no Asaas, ela aparece aqui com link de pagamento e NFS-e."
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto laptop:block">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-border text-text2">
                  <tr>
                    <th className="px-2 py-2 font-medium">Vencimento</th>
                    <th className="px-2 py-2 font-medium">Valor</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">Pagamento</th>
                    <th className="px-2 py-2 font-medium">NFS-e</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((invoice) => (
                    <InvoiceRow key={invoice.id} invoice={invoice} />
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-2 laptop:hidden">
              {data.invoices.map((invoice) => (
                <li
                  key={invoice.id}
                  className="space-y-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
                >
                  <InvoiceCard invoice={invoice} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-text">Escolher plano</h2>
          <p className="text-sm text-text2">
            Selecione o plano e a forma de pagamento. O checkout abre a fatura
            do Asaas em nova aba.
          </p>
        </div>

        <div className="grid gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
          {data.availablePlans.map((plan) => {
            const selected = planCode === plan.code;
            return (
              <button
                key={plan.code}
                type="button"
                onClick={() => setSelectedPlanCode(plan.code)}
                className={[
                  'min-h-touch rounded-lg border px-3 py-3 text-left transition',
                  selected
                    ? 'border-emerald bg-[color:var(--emerald-soft,var(--indigo-soft))]'
                    : 'border-border bg-surface2 hover:border-border2',
                ].join(' ')}
              >
                <p className="font-semibold text-text">{plan.name}</p>
                <p className="mt-1 font-mono text-sm tabular-nums text-text2">
                  {formatCentsBrl(plan.priceCents)}/mês
                </p>
                <p className="mt-2 text-xs text-text3">
                  {plan.maxClients} CNPJs · {plan.maxXmlsMonth} XMLs ·{' '}
                  {plan.maxAiCredits} IA
                </p>
              </button>
            );
          })}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-text">
            Forma de pagamento
          </legend>
          <div className="flex flex-wrap gap-2">
            {BILLING_TYPES.map((type) => (
              <Button
                key={type}
                type="button"
                variant={billingType === type ? 'primary' : 'secondary'}
                onClick={() => setBillingType(type)}
              >
                {billingTypeLabel(type)}
              </Button>
            ))}
          </div>
        </fieldset>

        <AuthErrorBanner error={checkoutError} />

        <Button
          type="button"
          disabled={checkoutMutation.isPending || !planCode}
          onClick={() => {
            setCheckoutError(null);
            const parsed = checkoutBillingRequestSchema.safeParse({
              planCode,
              billingType,
            });
            if (!parsed.success) {
              setCheckoutError({
                code: 'VALIDATION_FAILED',
                message: 'Informe plano e forma de pagamento válidos.',
                correlationId: 'client',
                status: 400,
              });
              return;
            }
            checkoutMutation.mutate(parsed.data);
          }}
        >
          {checkoutMutation.isPending ? 'Abrindo checkout…' : 'Ir para pagamento'}
        </Button>
      </section>
    </div>
  );
}

function InvoiceRow({
  invoice,
}: {
  invoice: TenantBillingResponse['invoices'][number];
}) {
  return (
    <tr className="border-b border-border/60">
      <td className="px-2 py-2 font-mono tabular-nums">
        {formatIsoDate(invoice.dueDate)}
      </td>
      <td className="px-2 py-2 font-mono tabular-nums">
        {formatCentsBrl(invoice.valueCents)}
      </td>
      <td className="px-2 py-2">{invoiceStatusLabel(invoice.status)}</td>
      <td className="px-2 py-2">
        {invoice.invoiceUrl ? (
          <a
            href={invoice.invoiceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch items-center text-indigo underline-offset-2 hover:underline"
          >
            Abrir fatura
          </a>
        ) : (
          <span className="text-text3">—</span>
        )}
      </td>
      <td className="px-2 py-2">
        {invoice.nfseUrl ? (
          <a
            href={invoice.nfseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch items-center text-indigo underline-offset-2 hover:underline"
          >
            Nota fiscal (NFS-e)
          </a>
        ) : (
          <span className="text-text3">Nota fiscal ainda não disponível</span>
        )}
      </td>
    </tr>
  );
}

function InvoiceCard({
  invoice,
}: {
  invoice: TenantBillingResponse['invoices'][number];
}) {
  return (
    <>
      <div className="flex justify-between gap-2">
        <span className="text-text2">Vencimento</span>
        <span className="font-mono tabular-nums">
          {formatIsoDate(invoice.dueDate)}
        </span>
      </div>
      <div className="flex justify-between gap-2">
        <span className="text-text2">Valor</span>
        <span className="font-mono tabular-nums">
          {formatCentsBrl(invoice.valueCents)}
        </span>
      </div>
      <div className="flex justify-between gap-2">
        <span className="text-text2">Status</span>
        <span>{invoiceStatusLabel(invoice.status)}</span>
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        {invoice.invoiceUrl ? (
          <a
            href={invoice.invoiceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch items-center text-indigo underline-offset-2 hover:underline"
          >
            Abrir fatura
          </a>
        ) : null}
        {invoice.nfseUrl ? (
          <a
            href={invoice.nfseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-touch items-center text-indigo underline-offset-2 hover:underline"
          >
            Nota fiscal (NFS-e)
          </a>
        ) : (
          <span className="text-text3">Nota fiscal ainda não disponível</span>
        )}
      </div>
    </>
  );
}
