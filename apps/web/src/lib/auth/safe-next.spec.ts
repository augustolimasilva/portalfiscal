import { describe, expect, it } from 'vitest';

import { sanitizeNextPath } from './safe-next';

describe('sanitizeNextPath', () => {
  it('neutraliza path traversal com ..', () => {
    expect(sanitizeNextPath('/app/../admin', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/admin/../app/gestao', 'platform')).toBe('/admin');
    expect(sanitizeNextPath('/app/%2e%2e/admin', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/app/..//evil.com', 'tenant')).toBe('/app');
  });

  it('mantém paths internos válidos do realm', () => {
    expect(sanitizeNextPath('/app/prioridades', 'tenant')).toBe(
      '/app/prioridades',
    );
    expect(sanitizeNextPath('/app/pareto', 'tenant')).toBe('/app/pareto');
    expect(sanitizeNextPath('/admin/tenants', 'platform')).toBe(
      '/admin/tenants',
    );
  });

  it('continua bloqueando payloads da Sprint 1', () => {
    expect(sanitizeNextPath('//evil.com', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('https://evil.com', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/\\evil.com', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('javascript:alert(1)', 'tenant')).toBe('/app');
  });

  it('rejeita caracteres de controle e encoding repetido', () => {
    expect(sanitizeNextPath('/app/\r\nSet-Cookie:x', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/app/\u0000admin', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/app/\u007Fpareto', 'tenant')).toBe('/app');
    expect(sanitizeNextPath('/app/%2525252e%2525252e/admin', 'tenant')).toBe(
      '/app',
    );
    expect(sanitizeNextPath('/app/%2e%2e/admin', 'tenant')).toBe('/app');
  });
});
