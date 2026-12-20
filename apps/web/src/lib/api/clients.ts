import { apiRequest } from './client';
import type {
  ClientAssignment,
  ClientRecord,
  ClientsListResponse,
} from './types-fiscal';

export type ListClientsParams = {
  page?: number;
  pageSize?: number;
  signal?: AbortSignal;
};

export const clientsApi = {
  list(params: ListClientsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return apiRequest<ClientsListResponse>(
      `/api/clients${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  getById(id: string, signal?: AbortSignal) {
    return apiRequest<ClientRecord>(`/api/clients/${id}`, { signal });
  },

  listAssignments(clientId: string, signal?: AbortSignal) {
    return apiRequest<{ data: ClientAssignment[] }>(
      `/api/clients/${clientId}/assignments`,
      { signal },
    );
  },

  assign(clientId: string, userId: string) {
    return apiRequest<ClientAssignment>(`/api/clients/${clientId}/assignments`, {
      method: 'POST',
      body: { userId },
    });
  },

  unassign(clientId: string, userId: string) {
    return apiRequest<{ ok: true }>(
      `/api/clients/${clientId}/assignments/${userId}`,
      { method: 'DELETE' },
    );
  },
};
