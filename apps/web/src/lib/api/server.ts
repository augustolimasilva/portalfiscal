import { errorEnvelopeSchema } from '@saas-fiscal/shared';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { sessionRefreshPath } from '@/lib/auth/safe-next';

import type { AuthRealm } from './client';
import { tenantSessionRedirectPath } from './server-session';
import {
  isApiError,
  type ApiError,
  type AuthMeResponse,
  type PlatformMeResponse,
} from './types';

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

async function currentPath(): Promise<string> {
  const store = await headers();
  return store.get('x-pathname') ?? '/';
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

function statusOf(error: unknown): number | null {
  if (isApiError(error)) {
    return error.status;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status: unknown }).status === 'number'
  ) {
    return (error as { status: number }).status;
  }
  return null;
}

export async function requireTenantSession(): Promise<AuthMeResponse> {
  try {
    return await serverApiGet<AuthMeResponse>('/api/auth/me', 'tenant');
  } catch (error) {
    const crossRealmOrEnded = tenantSessionRedirectPath(error);
    if (crossRealmOrEnded === '/admin') {
      redirect('/admin');
    }

    const status = statusOf(error);
    if (status === 401) {
      redirect(sessionRefreshPath('tenant', await currentPath()));
    }
    if (crossRealmOrEnded === '/login') {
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
    const status = statusOf(error);
    if (status === 401) {
      redirect(sessionRefreshPath('platform', await currentPath()));
    }
    if (status === 403 || status === 503) {
      redirect('/admin-login');
    }
    throw error;
  }
}

export async function requireTenantOwnerPage(): Promise<AuthMeResponse> {
  const me = await requireTenantSession();
  if (me.user.role !== 'TENANT_OWNER') {
    redirect('/app');
  }
  return me;
}
