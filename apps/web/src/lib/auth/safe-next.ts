import type { AuthRealm } from '@/lib/api/client';

export function defaultNextPath(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin' : '/app';
}

export function loginPathForRealm(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin-login' : '/login';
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

  if (
    !decoded.startsWith('/') ||
    decoded.startsWith('//') ||
    decoded.includes('\\') ||
    decoded.includes('://')
  ) {
    return fallback;
  }

  if (realm === 'platform') {
    return decoded.startsWith('/admin') ? decoded : fallback;
  }

  return decoded.startsWith('/app') ? decoded : fallback;
}

export function sessionRefreshPath(realm: AuthRealm, nextPath: string): string {
  const next = sanitizeNextPath(nextPath, realm);
  const params = new URLSearchParams({
    realm,
    next,
  });
  return `/session/refresh?${params.toString()}`;
}
