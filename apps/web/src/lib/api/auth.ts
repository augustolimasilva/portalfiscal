import type {
  AcceptInviteRequest,
  LoginPlatformRequest,
  LoginTenantRequest,
  RegisterTenantRequest,
  StartImpersonationRequest,
  Verify2faRequest,
} from '@saas-fiscal/shared';

import { apiRequest } from './client';
import type {
  AuthMeResponse,
  PlatformLoginResponse,
  PlatformMeResponse,
  PlatformTotpSetupResponse,
  StartImpersonationResponse,
  TenantLoginResponse,
  TenantRegisterResponse,
} from './types';

export const tenantAuthApi = {
  register(body: RegisterTenantRequest) {
    return apiRequest<TenantRegisterResponse>('/api/auth/register', {
      method: 'POST',
      body,
      realm: 'tenant',
      skipRefresh: true,
    });
  },

  login(body: LoginTenantRequest) {
    return apiRequest<TenantLoginResponse>('/api/auth/login', {
      method: 'POST',
      body,
      realm: 'tenant',
      skipRefresh: true,
    });
  },

  verify2fa(body: Verify2faRequest) {
    return apiRequest<{ requires2fa: false }>('/api/auth/2fa/verify', {
      method: 'POST',
      body,
      realm: 'tenant',
      skipRefresh: true,
    });
  },

  acceptInvite(body: AcceptInviteRequest) {
    return apiRequest<{ ok: true }>('/api/auth/invites/accept', {
      method: 'POST',
      body,
      realm: 'tenant',
      skipRefresh: true,
    });
  },

  me(signal?: AbortSignal) {
    return apiRequest<AuthMeResponse>('/api/auth/me', {
      realm: 'tenant',
      signal,
    });
  },

  logout() {
    return apiRequest<{ ok: true }>('/api/auth/logout', {
      method: 'POST',
      realm: 'tenant',
    });
  },
};

export const platformAuthApi = {
  login(body: LoginPlatformRequest) {
    return apiRequest<PlatformLoginResponse>('/api/admin/auth/login', {
      method: 'POST',
      body,
      realm: 'platform',
      skipRefresh: true,
    });
  },

  setup2fa(body: { challengeToken: string }) {
    return apiRequest<PlatformTotpSetupResponse>('/api/admin/auth/2fa/setup', {
      method: 'POST',
      body,
      realm: 'platform',
      skipRefresh: true,
    });
  },

  verify2fa(body: Verify2faRequest) {
    return apiRequest<{ ok: true }>('/api/admin/auth/2fa', {
      method: 'POST',
      body,
      realm: 'platform',
      skipRefresh: true,
    });
  },

  me(signal?: AbortSignal) {
    return apiRequest<PlatformMeResponse>('/api/admin/auth/me', {
      realm: 'platform',
      signal,
    });
  },

  logout() {
    return apiRequest<{ ok: true }>('/api/admin/auth/logout', {
      method: 'POST',
      realm: 'platform',
    });
  },
};

export const impersonationApi = {
  start(tenantId: string, body: StartImpersonationRequest) {
    return apiRequest<StartImpersonationResponse>(
      `/api/admin/impersonate/${tenantId}`,
      {
        method: 'POST',
        body,
        realm: 'platform',
      },
    );
  },

  end() {
    return apiRequest<{ ok: true; id: string }>('/api/admin/impersonate/end', {
      method: 'POST',
      realm: 'platform',
    });
  },
};
