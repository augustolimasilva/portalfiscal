import { errorEnvelopeSchema } from '@saas-fiscal/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import type { AuthRealm } from './client';
import type { ApiError, AuthMeResponse, PlatformMeResponse } from './types';

function apiBaseUrl(): string {
  return (
    process.env.API_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'http://127.0.0.1:3001'
  );
}

function toApiError(status: number, payload: unknown): ApiError {
  const parsed = errorEnvelopeSchema.safeParse(payload);
  if (parsed.success) {
    return { ...parsed.data, status };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Falha inesperada na comunicação com a API',
    correlationId: 'unknown',
    status,
  };
}

async function cookieHeader(): Promise<string> {
  const store = await cookies();
  return store
    .getAll()
    .map((item) => `${item.name}=${item.value}`)
    .join('; ');
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

async function serverApiGet<T>(path: string, _realm: AuthRealm): Promise<T> {
  const cookie = await cookieHeader();
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Cookie: cookie,
      },
      cache: 'no-store',
    });
  } catch {
    throw toApiError(503, {
      code: 'INTERNAL_ERROR',
      message: 'API indisponível no momento',
      correlationId: 'offline',
    });
  }

  const payload = await parseJson(response);
  if (!response.ok) {
    throw toApiError(response.status, payload);
  }
  return payload as T;
}

function shouldRedirectToLogin(error: unknown): boolean {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status: unknown }).status === 'number'
  ) {
    const status = (error as { status: number }).status;
    return status === 401 || status === 403 || status === 503;
  }
  return true;
}

export async function requireTenantSession(): Promise<AuthMeResponse> {
  try {
    return await serverApiGet<AuthMeResponse>('/api/auth/me', 'tenant');
  } catch (error) {
    if (shouldRedirectToLogin(error)) {
      redirect('/login');
    }
    throw error;
  }
}

export async function requirePlatformSession(): Promise<PlatformMeResponse> {
  try {
    return await serverApiGet<PlatformMeResponse>(
      '/api/admin/auth/me',
      'platform',
    );
  } catch (error) {
    if (shouldRedirectToLogin(error)) {
      redirect('/admin-login');
    }
    throw error;
  }
}
