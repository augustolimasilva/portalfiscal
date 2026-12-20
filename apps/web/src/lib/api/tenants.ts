import type { UpdateTenantSettingsRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  TenantOverview,
  TenantSettings,
  TenantUserRow,
} from './types-fiscal';

export const tenantsApi = {
  overview(signal?: AbortSignal) {
    return apiRequest<TenantOverview>('/api/tenants/overview', { signal });
  },

  listUsers(signal?: AbortSignal) {
    return apiRequest<{ data: TenantUserRow[] }>('/api/tenants/users', {
      signal,
    });
  },

  updateSettings(body: UpdateTenantSettingsRequest) {
    return apiRequest<TenantSettings>('/api/tenants/settings', {
      method: 'PATCH',
      body,
    });
  },
};
