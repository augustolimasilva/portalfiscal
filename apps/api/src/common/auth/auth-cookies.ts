import type { CookieOptions, Response } from 'express';

export const TENANT_ACCESS_COOKIE = 'fp_access';
export const TENANT_REFRESH_COOKIE = 'fp_refresh';
export const PLATFORM_ACCESS_COOKIE = 'fp_platform_access';
export const PLATFORM_REFRESH_COOKIE = 'fp_platform_refresh';

const ACCESS_MAX_AGE_MS = 15 * 60 * 1000;
const REFRESH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function baseCookieOptions(): CookieOptions {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
  };
}

export function setTenantAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const base = baseCookieOptions();
  res.cookie(TENANT_ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(TENANT_REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearTenantAuthCookies(res: Response): void {
  const base = baseCookieOptions();
  res.clearCookie(TENANT_ACCESS_COOKIE, base);
  res.clearCookie(TENANT_REFRESH_COOKIE, base);
}

export function setPlatformAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const base = baseCookieOptions();
  res.cookie(PLATFORM_ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(PLATFORM_REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearPlatformAuthCookies(res: Response): void {
  const base = baseCookieOptions();
  res.clearCookie(PLATFORM_ACCESS_COOKIE, base);
  res.clearCookie(PLATFORM_REFRESH_COOKIE, base);
}
