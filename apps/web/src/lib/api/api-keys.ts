import type { CreateApiKeyRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';

export type ApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitRpm: number;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export type ApiKeysListResponse = {
  data: ApiKeyRow[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export type CreateApiKeyResponse = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitRpm: number;
  createdAt: string;
  apiKey: string;
};

export const apiKeysApi = {
  list(params: { page?: number; pageSize?: number; signal?: AbortSignal } = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiRequest<ApiKeysListResponse>(
      `/api/api-keys${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  create(body: CreateApiKeyRequest) {
    return apiRequest<CreateApiKeyResponse>('/api/api-keys', {
      method: 'POST',
      body,
    });
  },

  revoke(id: string) {
    return apiRequest<void>(`/api/api-keys/${id}`, {
      method: 'DELETE',
    });
  },
};
