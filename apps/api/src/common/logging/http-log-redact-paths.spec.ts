import { describe, expect, it } from 'vitest';

import { HTTP_LOG_REDACT_PATHS } from './http-log-redact-paths';

describe('HTTP_LOG_REDACT_PATHS (CA-69.8 / CA-69.10)', () => {
  it('redige asaas-access-token e demais headers sensíveis', () => {
    expect(HTTP_LOG_REDACT_PATHS).toContain('req.headers["asaas-access-token"]');
    expect(HTTP_LOG_REDACT_PATHS).toContain('req.headers.authorization');
    expect(HTTP_LOG_REDACT_PATHS).toContain('req.headers.cookie');
    expect(HTTP_LOG_REDACT_PATHS).toContain('res.headers["set-cookie"]');
    expect(HTTP_LOG_REDACT_PATHS).toContain('req.headers["x-api-key"]');
    expect(HTTP_LOG_REDACT_PATHS).toContain('req.headers["proxy-authorization"]');
  });
});
