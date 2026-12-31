import type { CheckoutBillingRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';

export type BillingPlanSummary = {
  code: string;
  name: string;
  priceCents: number;
  maxClients: number;
  maxXmlsMonth: number;
  maxAiCredits: number;
  active?: boolean;
};

export type BillingEffectiveLimits = {
  maxClients: number;
  maxXmlsMonth: number;
  maxAiCredits: number;
  overridden: boolean;
};

export type BillingInvoice = {
  id: string;
  status: string;
  valueCents: number;
  dueDate: string;
  invoiceUrl: string | null;
  nfseUrl: string | null;
};

export type TenantBillingResponse = {
  plan: BillingPlanSummary;
  effectiveLimits: BillingEffectiveLimits;
  tenantStatus: string;
  trialEndsAt: string | null;
  subscription: {
    status: 'ACTIVE' | 'OVERDUE' | 'TRIAL' | 'CANCELED';
    currentPeriodEnd: string | null;
  } | null;
  quotas: {
    clientsUsed: number;
    clientsMax: number;
    xmlsMonthUsed: number;
    xmlsMonthMax: number;
    aiCreditsUsed: number;
    aiCreditsMax: number;
    window: { startUtc: string; endUtc: string };
  };
  invoices: BillingInvoice[];
  availablePlans: BillingPlanSummary[];
};

export type CheckoutBillingResponse = {
  invoiceUrl: string;
  asaasSubId: string;
};

export const billingApi = {
  get(signal?: AbortSignal) {
    return apiRequest<TenantBillingResponse>('/api/tenants/billing', {
      signal,
    });
  },

  checkout(body: CheckoutBillingRequest) {
    return apiRequest<CheckoutBillingResponse>('/api/tenants/billing/checkout', {
      method: 'POST',
      body,
    });
  },
};
