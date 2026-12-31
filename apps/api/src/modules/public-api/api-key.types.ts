import type { ApiKeyScope } from '@saas-fiscal/shared';

export type ApiKeyAuthContext = {
  apiKeyId: string;
  tenantId: string;
  scopes: ApiKeyScope[];
  rateLimitRpm: number;
};

export type ApiKeyLookupRow = {
  id: string;
  tenant_id: string;
  scopes: string[];
  rate_limit_rpm: number;
  revoked_at: Date | null;
};

export const API_KEY_SCOPES = [
  'audits:write',
  'audits:read',
  'classify:write',
] as const satisfies readonly ApiKeyScope[];

export const PUBLIC_API_MAX_XMLS_PER_BATCH = 2_000;
