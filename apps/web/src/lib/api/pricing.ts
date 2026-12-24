import type { PricingSimulateRequest } from '@saas-fiscal/shared';

import {
  apiDownload,
  apiRequest,
  triggerBrowserDownload,
} from './client';
import type {
  PricingSimulateResponse,
  PricingSimulationsListResponse,
} from './types-fiscal';

export type ListPricingSimulationsParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  competence?: string;
  signal?: AbortSignal;
};

export const pricingApi = {
  simulate(body: PricingSimulateRequest) {
    return apiRequest<PricingSimulateResponse>('/api/pricing/simulate', {
      method: 'POST',
      body,
    });
  },

  list(params: ListPricingSimulationsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.competence) search.set('competence', params.competence);
    const qs = search.toString();
    return apiRequest<PricingSimulationsListResponse>(
      `/api/pricing/simulations${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  async exportAndDownload(
    simulationId: string,
    format: 'csv' | 'xlsx' | 'pdf',
    signal?: AbortSignal,
  ) {
    const { blob, filename } = await apiDownload(
      `/api/pricing/simulations/${simulationId}/export?format=${format}`,
      {
        signal,
        fallbackFilename: `precificacao-2027-${simulationId}.${format}`,
      },
    );
    triggerBrowserDownload(blob, filename);
    return { filename };
  },
};
