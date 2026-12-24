import type { SimplesCompareRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type { SimplesCompareResponse } from './types-fiscal';

export const simplesApi = {
  compare(body: SimplesCompareRequest) {
    return apiRequest<SimplesCompareResponse>('/api/simples/compare', {
      method: 'POST',
      body,
    });
  },
};
