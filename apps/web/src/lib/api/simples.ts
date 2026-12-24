import type { SimplesCompareRequest } from '@saas-fiscal/shared';

import {
  apiDownload,
  apiRequest,
  triggerBrowserDownload,
} from './client';
import type { SimplesCompareResponse } from './types-fiscal';

export const simplesApi = {
  compare(body: SimplesCompareRequest) {
    return apiRequest<SimplesCompareResponse>('/api/simples/compare', {
      method: 'POST',
      body,
    });
  },

  async downloadPdf(simulationId: string, signal?: AbortSignal) {
    const { blob, filename } = await apiDownload(
      `/api/simples/simulations/${simulationId}/pdf`,
      {
        signal,
        fallbackFilename: `simples-vs-regular-${simulationId}.pdf`,
      },
    );
    triggerBrowserDownload(blob, filename);
    return { filename };
  },
};
