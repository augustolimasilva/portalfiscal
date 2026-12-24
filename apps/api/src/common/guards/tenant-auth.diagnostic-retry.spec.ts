import { describe, expect, it } from 'vitest';

/**
 * Espelha a regex do TenantAuthGuard (âncora ^ obrigatória — N3/QA).
 */
const DIAGNOSTIC_RETRY_PATH =
  /^\/api\/integrations\/capture-jobs\/[^/]+\/retry\/?$/i;

describe('DIAGNOSTIC_RETRY path regex', () => {
  it('aceita a rota oficial com âncora inicial', () => {
    expect(
      DIAGNOSTIC_RETRY_PATH.test(
        '/api/integrations/capture-jobs/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/retry',
      ),
    ).toBe(true);
  });

  it('não libera por substring em path maior', () => {
    expect(
      DIAGNOSTIC_RETRY_PATH.test(
        '/evil/api/integrations/capture-jobs/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/retry',
      ),
    ).toBe(false);
    expect(
      DIAGNOSTIC_RETRY_PATH.test(
        '/api/integrations/capture-jobs/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/retry/extra',
      ),
    ).toBe(false);
  });
});
