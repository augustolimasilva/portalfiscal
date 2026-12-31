import { describe, expect, it } from 'vitest';

import { sanitizeAuditPayload } from './admin-audit-sanitize';

describe('sanitizeAuditPayload', () => {
  it('redige chaves sensíveis em qualquer profundidade', () => {
    const input = {
      reason: 'Ticket #1',
      apiKey: 'fp_live_secret',
      nested: {
        passwordHash: 'x',
        tokenValue: 'y',
        ok: 1,
        list: [{ webhookSecret: 'z', name: 'a' }],
      },
      credentialEnc: 'iv:tag:cipher',
    };

    expect(sanitizeAuditPayload(input)).toEqual({
      reason: 'Ticket #1',
      apiKey: '[REDACTED]',
      nested: {
        passwordHash: '[REDACTED]',
        tokenValue: '[REDACTED]',
        ok: 1,
        list: [{ webhookSecret: '[REDACTED]', name: 'a' }],
      },
      credentialEnc: '[REDACTED]',
    });
  });
});
