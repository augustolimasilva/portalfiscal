import { apiRequest, apiUpload } from './client';
import type {
  BatchProgressEvent,
  BatchRecord,
  BatchesListResponse,
  UploadBatchResponse,
} from './types-fiscal';

export type ListBatchesParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  competence?: string;
  status?: string;
  signal?: AbortSignal;
};

export const batchesApi = {
  list(params: ListBatchesParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.competence) search.set('competence', params.competence);
    if (params.status) search.set('status', params.status);
    const qs = search.toString();
    return apiRequest<BatchesListResponse>(
      `/api/batches${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  getOne(batchId: string, signal?: AbortSignal) {
    return apiRequest<BatchRecord>(`/api/batches/${batchId}`, { signal });
  },

  upload(input: {
    file: File;
    clientId: string;
    competence: string;
    signal?: AbortSignal;
  }) {
    const formData = new FormData();
    formData.append('file', input.file);
    formData.append('clientId', input.clientId);
    formData.append('competence', input.competence);
    return apiUpload<UploadBatchResponse>('/api/batches/upload', formData, {
      signal: input.signal,
    });
  },

  /** Converte BatchRecord em evento de progresso (fallback de polling). */
  toProgressEvent(batch: BatchRecord): BatchProgressEvent {
    return {
      batchId: batch.id,
      status: batch.status,
      processedFiles: batch.processedFiles,
      totalFiles: batch.totalFiles,
      failedFiles: batch.failedFiles,
      percent: batch.percent,
    };
  },
};
