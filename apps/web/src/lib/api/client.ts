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

const refreshInFlight: Partial<Record<AuthRealm, Promise<boolean>>> = {};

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

async function postRefresh(realm: AuthRealm): Promise<boolean> {
  const path =
    realm === 'platform' ? '/api/admin/auth/refresh' : '/api/auth/refresh';
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  return response.ok;
}

/** Refresh silencioso com single-flight por realm (evita reuso concorrente). */
export function refreshSession(realm: AuthRealm): Promise<boolean> {
  const existing = refreshInFlight[realm];
  if (existing) {
    return existing;
  }

  const pending = postRefresh(realm).finally(() => {
    delete refreshInFlight[realm];
  });
  refreshInFlight[realm] = pending;
  return pending;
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
    const refreshed = await refreshSession(realm);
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

type UploadOptions = {
  signal?: AbortSignal;
  skipRefresh?: boolean;
  realm?: AuthRealm;
};

/**
 * Upload multipart/form-data sem forçar Content-Type (boundary do browser).
 * Usado por `POST /api/batches/upload` (resposta 202).
 */
export async function apiUpload<T>(
  path: string,
  formData: FormData,
  options: UploadOptions = {},
): Promise<T> {
  const realm = options.realm ?? 'tenant';
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    body: formData,
    signal: options.signal,
  });

  if (
    response.status === 401 &&
    !options.skipRefresh &&
    !path.endsWith('/refresh')
  ) {
    const refreshed = await refreshSession(realm);
    if (refreshed) {
      return apiUpload<T>(path, formData, { ...options, skipRefresh: true });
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

type DownloadOptions = {
  signal?: AbortSignal;
  skipRefresh?: boolean;
  realm?: AuthRealm;
  fallbackFilename?: string;
};

/**
 * Download binário (CSV/XLSX) com cookies de sessão e tratamento de envelope JSON de erro.
 */
export async function apiDownload(
  path: string,
  options: DownloadOptions = {},
): Promise<{ blob: Blob; filename: string }> {
  const realm = options.realm ?? 'tenant';
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: '*/*' },
    signal: options.signal,
  });

  if (
    response.status === 401 &&
    !options.skipRefresh &&
    !path.endsWith('/refresh')
  ) {
    const refreshed = await refreshSession(realm);
    if (refreshed) {
      return apiDownload(path, { ...options, skipRefresh: true });
    }
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const matched = /filename="([^"]+)"/i.exec(disposition);
  const filename =
    matched?.[1] ?? options.fallbackFilename ?? 'download.bin';

  if (!response.ok) {
    const payload = await parseJson(response);
    throw toApiError(response.status, payload);
  }

  const blob = await response.blob();
  return { blob, filename };
}

/** Dispara o download no browser a partir de um Blob. */
export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
