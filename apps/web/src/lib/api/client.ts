import { errorEnvelopeSchema, type ErrorEnvelope } from '@saas-fiscal/shared';

import { type ApiError } from './types';

export type AuthRealm = 'tenant' | 'platform';

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Evita loop infinito no refresh. */
  skipRefresh?: boolean;
  realm?: AuthRealm;
};

function toApiError(status: number, payload: unknown): ApiError {
  const parsed = errorEnvelopeSchema.safeParse(payload);
  if (parsed.success) {
    return { ...parsed.data, status };
  }

  const fallback: ErrorEnvelope = {
    code: 'INTERNAL_ERROR',
    message: 'Falha inesperada na comunicação com a API',
    correlationId: 'unknown',
  };
  return { ...fallback, status };
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

async function tryRefresh(realm: AuthRealm): Promise<boolean> {
  const path =
    realm === 'platform' ? '/api/admin/auth/refresh' : '/api/auth/refresh';
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  return response.ok;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const realm = options.realm ?? 'tenant';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (
    response.status === 401 &&
    !options.skipRefresh &&
    !path.endsWith('/refresh') &&
    !path.endsWith('/login') &&
    !path.includes('/2fa')
  ) {
    const refreshed = await tryRefresh(realm);
    if (refreshed) {
      return apiRequest<T>(path, { ...options, skipRefresh: true });
    }
  }

  const payload = await parseJson(response);

  if (!response.ok) {
    throw toApiError(response.status, payload);
  }

  return payload as T;
}

export function getLoginPath(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin-login' : '/login';
}
