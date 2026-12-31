import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  generateApiKeyMaterial,
  hashApiKey,
  isWellFormedApiKey,
} from './api-key-crypto';

describe('api-key-crypto', () => {
  it('gera fp_live_ com prefixo 16 chars e hash SHA-256', () => {
    const material = generateApiKeyMaterial();
    expect(material.keyPrefix).toMatch(/^fp_live_[0-9A-Za-z]{8}$/);
    expect(material.keyPrefix).toHaveLength(16);
    expect(material.apiKey.startsWith(material.keyPrefix + '_')).toBe(true);
    expect(isWellFormedApiKey(material.apiKey)).toBe(true);
    expect(material.keyHash).toBe(
      createHash('sha256').update(material.apiKey, 'utf8').digest('hex'),
    );
    expect(hashApiKey(material.apiKey)).toBe(material.keyHash);
  });

  it('rejeita formato inválido', () => {
    expect(isWellFormedApiKey('pf_live_abcdefgh_xxxxxxxx')).toBe(false);
    expect(isWellFormedApiKey('fp_live_short_x')).toBe(false);
    expect(isWellFormedApiKey('')).toBe(false);
  });
});
