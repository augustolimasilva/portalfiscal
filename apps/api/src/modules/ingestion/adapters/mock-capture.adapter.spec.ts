import { describe, expect, it } from 'vitest';

import { MockCaptureAdapter } from './mock-capture.adapter';

describe('MockCaptureAdapter', () => {
  it('sincroniza incrementalmente por NSU', async () => {
    const adapter = new MockCaptureAdapter('SIEG');
    const first = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { mockDocs: '2' },
      lastNsu: null,
      limit: 10,
    });
    expect(first.documents).toHaveLength(2);
    expect(first.nextNsu).toBe('2');

    const second = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { mockDocs: '1' },
      lastNsu: first.nextNsu,
      limit: 10,
    });
    expect(second.documents).toHaveLength(1);
    expect(second.nextNsu).toBe('3');
    expect(second.documents[0]?.accessKey44).toHaveLength(44);
  });
});
