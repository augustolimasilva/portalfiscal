import type { AuthRealm } from '@/lib/api/client';

export function defaultNextPath(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin' : '/app';
}

export function loginPathForRealm(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin-login' : '/login';
}

function isInternalPath(value: string): boolean {
  return (
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('://') &&
    !value.includes('\0')
  );
}

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

/** Aceita apenas paths relativos internos do realm correspondente. */
export function sanitizeNextPath(
  raw: string | null | undefined,
  realm: AuthRealm,
): string {
  const fallback = defaultNextPath(realm);
  if (!raw) {
    return fallback;
  }

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }

  if (!isInternalPath(decoded)) {
    return fallback;
  }

  if (realm === 'platform') {
    return matchesPrefix(decoded, '/admin') &&
      !decoded.startsWith('/admin-login') &&
      !decoded.startsWith('/admin-auth')
      ? decoded
      : fallback;
  }

  return matchesPrefix(decoded, '/app') ? decoded : fallback;
}

export function sessionRefreshPath(realm: AuthRealm, nextPath: string): string {
  const next = sanitizeNextPath(nextPath, realm);
  const params = new URLSearchParams({ next });
  const base = realm === 'platform' ? '/admin-auth/refresh' : '/auth/refresh';
  return `${base}?${params.toString()}`;
}
