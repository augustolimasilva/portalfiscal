import type {
  GenerateReportRequest,
  ReportTypeName,
} from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  GenerateReportAccepted,
  ReportDownloadResponse,
  ReportListResponse,
  ReportPreviewResponse,
} from './types-fiscal';

export type ListReportsParams = {
  page?: number;
  pageSize?: number;
  clientId?: string;
  competence?: string;
  type?: ReportTypeName;
  signal?: AbortSignal;
};

export const reportsApi = {
  list(params: ListReportsParams = {}) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.clientId) search.set('clientId', params.clientId);
    if (params.competence) search.set('competence', params.competence);
    if (params.type) search.set('type', params.type);
    const qs = search.toString();
    return apiRequest<ReportListResponse>(
      `/api/reports${qs ? `?${qs}` : ''}`,
      { signal: params.signal },
    );
  },

  generate(body: GenerateReportRequest) {
    return apiRequest<GenerateReportAccepted>('/api/reports/generate', {
      method: 'POST',
      body,
    });
  },

  preview(reportId: string, signal?: AbortSignal) {
    return apiRequest<ReportPreviewResponse>(
      `/api/reports/${reportId}/preview`,
      { signal },
    );
  },

  download(reportId: string, signal?: AbortSignal) {
    return apiRequest<ReportDownloadResponse>(
      `/api/reports/${reportId}/download`,
      { signal },
    );
  },
};
