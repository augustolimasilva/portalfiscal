import type { PricingExplainRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  ExplainFindingResponse,
  ExplainPricingResponse,
} from './types-fiscal';

export const aiApi = {
  explainFinding(findingId: string) {
    return apiRequest<ExplainFindingResponse>(
      `/api/ai/findings/${findingId}/explain`,
      { method: 'POST' },
    );
  },

  explainPricing(simulationId: string, body: PricingExplainRequest = {}) {
    return apiRequest<ExplainPricingResponse>(
      `/api/ai/pricing/${simulationId}/explain`,
      { method: 'POST', body },
    );
  },
};
