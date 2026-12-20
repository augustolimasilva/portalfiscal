import { ErrorCodes } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

import { tenantSessionRedirectPath } from './server-session';

describe('tenantSessionRedirectPath (#17 AUTH_CROSS_REALM)', () => {
  it('redireciona AUTH_CROSS_REALM e IMPERSONATION_NOT_ACTIVE para /admin', () => {
    expect(
      tenantSessionRedirectPath({
        code: ErrorCodes.AUTH_CROSS_REALM,
        message: 'x',
        correlationId: 'c',
        status: 403,
      }),
    ).toBe('/admin');
    expect(
      tenantSessionRedirectPath({
        code: ErrorCodes.IMPERSONATION_NOT_ACTIVE,
        message: 'x',
        correlationId: 'c',
        status: 403,
      }),
    ).toBe('/admin');
  });

  it('mantém demais 403 em /login', () => {
    expect(
      tenantSessionRedirectPath({
        code: ErrorCodes.CLIENT_NOT_ASSIGNED,
        message: 'x',
        correlationId: 'c',
        status: 403,
      }),
    ).toBe('/login');
  });
});
