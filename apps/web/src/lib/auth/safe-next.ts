import type { AuthRealm } from '@/lib/api/client';

const CONTROL_CHARS = /[\u0000-\u001F\u007F\r\n]/;
const MAX_DECODE_ROUNDS = 5;

export function defaultNextPath(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin' : '/app';
}

export function loginPathForRealm(realm: AuthRealm): string {
  return realm === 'platform' ? '/admin-login' : '/login';
}

function hasControlChars(value: string): boolean {
  return CONTROL_CHARS.test(value);
}

function isInternalPath(value: string): boolean {
  return (
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !value.includes('://') &&
    !hasControlChars(value)
  );
}

function matchesPrefix(path: string, prefix: string): boolean {
  return (
    path === prefix ||
    path.startsWith(`${prefix}/`) ||
    path.startsWith(`${prefix}?`)
  );
}

/**
 * Normaliza segmentos `.` / `..` (e equivalentes já decodificados) sem
 * permitir escape da raiz. Retorna null se o path for inválido ou atravessar `/`.
 */
function normalizeInternalPath(raw: string): string | null {
  const [pathPart, queryPart] = raw.split('?', 2);
  if (!pathPart || !pathPart.startsWith('/')) {
    return null;
  }

  const segments = pathPart.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (resolved.length === 0) {
        return null;
      }
      resolved.pop();
      continue;
    }
    if (
      segment.includes('/') ||
      segment.includes('\\') ||
      hasControlChars(segment) ||
      segment.includes('%')
    ) {
      return null;
    }
    resolved.push(segment);
  }

  const normalized = `/${resolved.join('/')}`;
  if (queryPart !== undefined) {
    if (hasControlChars(queryPart) || queryPart.includes('%')) {
      return null;
    }
    return `${normalized}?${queryPart}`;
  }
  return normalized === '/' ? '/' : normalized.replace(/\/$/, '') || '/';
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

  if (hasControlChars(raw)) {
    return fallback;
  }

  let decoded = raw;
  try {
    for (let i = 0; i < MAX_DECODE_ROUNDS; i += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
      if (i === MAX_DECODE_ROUNDS - 1 && decodeURIComponent(decoded) !== decoded) {
        return fallback;
      }
    }
  } catch {
    return fallback;
  }

  if (decoded.includes('%') || hasControlChars(decoded) || !isInternalPath(decoded)) {
    return fallback;
  }

  const normalized = normalizeInternalPath(decoded);
  if (!normalized || !isInternalPath(normalized)) {
    return fallback;
  }

  if (realm === 'platform') {
    return matchesPrefix(normalized, '/admin') &&
      !normalized.startsWith('/admin-login') &&
      !normalized.startsWith('/admin-auth')
      ? normalized
      : fallback;
  }

  return matchesPrefix(normalized, '/app') ? normalized : fallback;
}

export function sessionRefreshPath(realm: AuthRealm, nextPath: string): string {
  const next = sanitizeNextPath(nextPath, realm);
  const params = new URLSearchParams({ next });
  const base = realm === 'platform' ? '/admin-auth/refresh' : '/auth/refresh';
  return `${base}?${params.toString()}`;
}
