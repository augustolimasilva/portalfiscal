import type { ApiKeyScope } from '@saas-fiscal/shared';

const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  'audits:read': 'Consultar auditorias',
  'audits:write': 'Enviar documentos para auditoria',
  'classify:write': 'Sugerir classificação tributária',
};

export const API_KEY_SCOPES: ApiKeyScope[] = [
  'audits:read',
  'audits:write',
  'classify:write',
];

export function apiKeyScopeLabel(scope: string): string {
  if (scope in SCOPE_LABELS) {
    return SCOPE_LABELS[scope as ApiKeyScope];
  }
  return scope;
}

export function formatApiKeyScopes(scopes: string[]): string {
  return scopes.map(apiKeyScopeLabel).join(' · ');
}
