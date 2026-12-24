import type { CreateCbsReconciliationRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  CbsReconciliationCreateResponse,
  ReconciliationListResponse,
} from './types-fiscal';

export type ListReconciliationsParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  competence?: string;
  signal?: AbortSignal;
};

export const reconciliationsApi = {
  createCbs(body: CreateCbsReconciliationRequest) {
    return apiRequest<CbsReconciliationCreateResponse>(
      '/api/reconciliations/cbs',
      { method: 'POST', body },
    );
  },

  list(params: ListReconciliationsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.competence) search.set('competence', params.competence);
    const qs = search.toString();
    return apiRequest<ReconciliationListResponse>(
      `/api/reconciliations${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },
};
