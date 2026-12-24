import type { UpdateFindingStatusRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  ParetoFindingsResponse,
  ParetoSummaryResponse,
  UpdateFindingStatusResponse,
} from './types-fiscal';

export type ParetoSummaryParams = {
  competence: string;
  clientId?: string;
  signal?: AbortSignal;
};

export type ParetoFindingsParams = {
  page?: number;
  pageSize?: number;
  competence?: string;
  clientId?: string;
  status?: string;
  severity?: string;
  signal?: AbortSignal;
};

/** Cliente da API canônica `/api/prioridades/*` (alias `/api/pareto/*` permanece no backend). */
export const paretoApi = {
  summary(params: ParetoSummaryParams) {
    const search = new URLSearchParams();
    search.set('competence', params.competence);
    if (params.clientId) search.set('clientId', params.clientId);
    return apiRequest<ParetoSummaryResponse>(
      `/api/prioridades/summary?${search.toString()}`,
      { signal: params.signal },
    );
  },

  findings(params: ParetoFindingsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.competence) search.set('competence', params.competence);
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.status) search.set('status', params.status);
    if (params.severity) search.set('severity', params.severity);
    const qs = search.toString();
    return apiRequest<ParetoFindingsResponse>(
      `/api/prioridades/findings${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  updateStatus(findingId: string, body: UpdateFindingStatusRequest) {
    return apiRequest<UpdateFindingStatusResponse>(
      `/api/prioridades/findings/${findingId}/status`,
      { method: 'PATCH', body },
    );
  },
};

export const prioridadesApi = paretoApi;
