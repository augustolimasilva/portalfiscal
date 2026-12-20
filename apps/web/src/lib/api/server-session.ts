import { ErrorCodes } from '@saas-fiscal/shared';

import { isApiError } from './types';

/**
 * Decide o redirect de SSR para sessão de escritório.
 * Extraído para testes unitários do item #17 (AUTH_CROSS_REALM).
 */
export function tenantSessionRedirectPath(error: unknown): string | null {
  if (
    isApiError(error) &&
    (error.code === ErrorCodes.IMPERSONATION_NOT_ACTIVE ||
      error.code === ErrorCodes.AUTH_CROSS_REALM)
  ) {
    return '/admin';
  }

  const status =
    isApiError(error)
      ? error.status
      : typeof error === 'object' &&
          error !== null &&
          'status' in error &&
          typeof (error as { status: unknown }).status === 'number'
        ? (error as { status: number }).status
        : null;

  if (status === 403 || status === 503) {
    return '/login';
  }
  return null;
}
