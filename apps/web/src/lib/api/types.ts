import type { ErrorEnvelope } from '@saas-fiscal/shared';

export type TenantRole =
  | 'TENANT_OWNER'
  | 'FISCAL_ADMIN'
  | 'FISCAL_ANALYST'
  | 'VIEWER';

export type PlatformRole =
  | 'PLATFORM_SUPER_ADMIN'
  | 'PLATFORM_SUPPORT'
  | 'PLATFORM_SALES_CS';

export type ImpersonationMode = 'READ_ONLY' | 'DIAGNOSTIC_RETRY';

export type TenantOption = {
  tenantId: string;
  slug: string;
  name: string;
};

export type TenantLoginSuccess = {
  requires2fa: false;
};

export type TenantLogin2faChallenge = {
  requires2fa: true;
  challengeToken: string;
};

export type TenantLoginResponse =
  | TenantLoginSuccess
  | TenantLogin2faChallenge;

export type TenantRegisterResponse = {
  user: {
    id: string;
    name: string;
    email: string;
    role: TenantRole;
  };
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: string;
  };
  accessTokenExpiresIn: number;
};

export type TenantAccessLevel = 'FULL' | 'READ_ONLY' | 'BLOCKED';

export type AuthMeResponse = {
  user: {
    id: string;
    name: string;
    email: string;
    role: TenantRole;
    crcNumber?: string;
    totpEnabled: boolean;
  };
  tenant: {
    id: string;
    name: string;
    cnpj: string;
    status: string;
    openQueueEnabled: boolean;
    planCode: string;
    accessLevel?: TenantAccessLevel;
  };
  quotas: {
    clientsUsed: number;
    clientsMax: number;
    xmlsMonthUsed: number;
    xmlsMonthMax: number;
    aiCreditsUsed: number;
    aiCreditsMax: number;
  };
  impersonation?: {
    id: string;
    platformUserName: string;
    mode: ImpersonationMode;
    expiresAt: string;
    reason: string;
  };
};

export type PlatformLoginResponse = {
  requires2fa: true;
  requires2faSetup: boolean;
  challengeToken: string;
};

export type PlatformTotpSetupResponse = {
  otpauthUrl: string;
  secret: string;
  challengeToken: string;
};

export type PlatformMeResponse = {
  user: {
    id: string;
    email: string;
    name: string;
    role: PlatformRole;
    totpEnabled: boolean;
    lastLoginAt: string | null;
  };
};

export type StartImpersonationResponse = {
  id: string;
  tenantId: string;
  tenantName: string;
  mode: ImpersonationMode;
  reason: string;
  startedAt: string;
  expiresAt: string;
  platformUserName: string;
};

export type ApiError = ErrorEnvelope & {
  status: number;
};

export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    'correlationId' in error &&
    'status' in error
  );
}
