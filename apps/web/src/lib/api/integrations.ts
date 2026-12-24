import type { CreateIntegrationRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  CaptureJobListResponse,
  IntegrationListResponse,
  IntegrationPublic,
  IntegrationSyncAccepted,
} from './types-fiscal';

export type ListCaptureJobsParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  credentialId?: string;
  signal?: AbortSignal;
};

export const integrationsApi = {
  list(signal?: AbortSignal) {
    return apiRequest<IntegrationListResponse>('/api/integrations', {
      signal,
    });
  },

  create(body: CreateIntegrationRequest) {
    return apiRequest<IntegrationPublic>('/api/integrations', {
      method: 'POST',
      body,
    });
  },

  sync(credentialId: string) {
    return apiRequest<IntegrationSyncAccepted>(
      `/api/integrations/${credentialId}/sync`,
      { method: 'POST' },
    );
  },

  listCaptureJobs(params: ListCaptureJobsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.credentialId) search.set('credentialId', params.credentialId);
    const qs = search.toString();
    return apiRequest<CaptureJobListResponse>(
      `/api/integrations/capture-jobs${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },
};
