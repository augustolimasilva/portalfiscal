import type { CookieOptions, Response } from 'express';

export const TENANT_ACCESS_COOKIE = 'fp_access';
export const TENANT_REFRESH_COOKIE = 'fp_refresh';
export const PLATFORM_ACCESS_COOKIE = 'fp_platform_access';
export const PLATFORM_REFRESH_COOKIE = 'fp_platform_refresh';

const ACCESS_MAX_AGE_MS = 15 * 60 * 1000;
const REFRESH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const TENANT_REFRESH_PATH = '/api/auth';
const PLATFORM_REFRESH_PATH = '/api/admin/auth';

function baseCookieOptions(path = '/'): CookieOptions {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path,
  };
}

export function setTenantAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(TENANT_ACCESS_COOKIE, tokens.accessToken, {
    ...baseCookieOptions('/'),
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(TENANT_REFRESH_COOKIE, tokens.refreshToken, {
    ...baseCookieOptions(TENANT_REFRESH_PATH),
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearTenantAuthCookies(res: Response): void {
  res.clearCookie(TENANT_ACCESS_COOKIE, baseCookieOptions('/'));
  res.clearCookie(TENANT_REFRESH_COOKIE, baseCookieOptions(TENANT_REFRESH_PATH));
}

export function setPlatformAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  res.cookie(PLATFORM_ACCESS_COOKIE, tokens.accessToken, {
    ...baseCookieOptions('/'),
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(PLATFORM_REFRESH_COOKIE, tokens.refreshToken, {
    ...baseCookieOptions(PLATFORM_REFRESH_PATH),
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearPlatformAuthCookies(res: Response): void {
  res.clearCookie(PLATFORM_ACCESS_COOKIE, baseCookieOptions('/'));
  res.clearCookie(
    PLATFORM_REFRESH_COOKIE,
    baseCookieOptions(PLATFORM_REFRESH_PATH),
  );
}
