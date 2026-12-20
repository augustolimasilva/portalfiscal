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

export type TenantAuthContext = {
  realm: 'tenant';
  userId: string;
  tenantId: string;
  role: TenantRole;
  email: string;
  impersonationId?: string;
  impersonationMode?: ImpersonationMode;
  platformUserId?: string;
  platformUserName?: string;
  impersonationReason?: string;
  impersonationExpiresAt?: string;
};

export type PlatformAuthContext = {
  realm: 'platform';
  userId: string;
  role: PlatformRole;
  email: string;
  totpVerified: boolean;
};

export type AuthContext = TenantAuthContext | PlatformAuthContext;

export type TenantAccessClaims = {
  typ: 'tenant_access';
  sub: string;
  tenantId: string;
  role: TenantRole;
  email: string;
  impersonationId?: string;
};

export type TenantRefreshClaims = {
  typ: 'tenant_refresh';
  sub: string;
  tenantId: string;
  familyId: string;
};

export type PlatformAccessClaims = {
  typ: 'platform_access';
  sub: string;
  role: PlatformRole;
  email: string;
  totpVerified: boolean;
};

export type PlatformRefreshClaims = {
  typ: 'platform_refresh';
  sub: string;
  familyId: string;
};

export type ChallengeClaims = {
  typ: 'tenant_2fa_challenge' | 'platform_2fa_challenge' | 'platform_2fa_setup';
  sub: string;
  email: string;
  tenantId?: string;
  role?: TenantRole | PlatformRole;
  /** Vincula o challenge ao estado do segredo TOTP no momento da emissão. */
  totpBinding?: string;
  jti?: string;
};
