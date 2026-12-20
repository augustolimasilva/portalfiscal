import type {
  ApproveCatalogSuggestionRequest,
  ClassifyCclasstribRequest,
} from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  ApproveCatalogResponse,
  CatalogListResponse,
  ClassifyResponse,
} from './types-fiscal';

export type ListCatalogParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  ncm?: string;
  status?: string;
  signal?: AbortSignal;
};

export const catalogApi = {
  list(params: ListCatalogParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.ncm) search.set('ncm', params.ncm);
    if (params.status) search.set('status', params.status);
    const qs = search.toString();
    return apiRequest<CatalogListResponse>(
      `/api/catalog${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  classify(body: ClassifyCclasstribRequest) {
    return apiRequest<ClassifyResponse>('/api/ai/classify/cclasstrib', {
      method: 'POST',
      body,
    });
  },

  approve(catalogId: string, body: ApproveCatalogSuggestionRequest) {
    return apiRequest<ApproveCatalogResponse>(
      `/api/ai/suggestions/${catalogId}/approve`,
      { method: 'POST', body },
    );
  },
};
