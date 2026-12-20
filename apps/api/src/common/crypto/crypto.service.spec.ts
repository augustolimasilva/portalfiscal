import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiException } from '../errors/api.exception';
import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  const previous = process.env.ENCRYPTION_MASTER_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_MASTER_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  });

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });

  it('criptografa e descriptografa com AES-256-GCM', () => {
    const crypto = new CryptoService();
    const payload = crypto.encrypt('segredo-totp-123');
    const parts = payload.split(':');
    expect(parts).toHaveLength(3);
    expect(Buffer.from(parts[0]!, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[1]!, 'base64')).toHaveLength(16);
    expect(crypto.decrypt(payload)).toBe('segredo-totp-123');
  });

  it('criptografa e descriptografa string vazia', () => {
    const crypto = new CryptoService();
    const payload = crypto.encrypt('');
    expect(crypto.decrypt(payload)).toBe('');
  });

  it('usa IV diferente a cada encrypt', () => {
    const crypto = new CryptoService();
    const a = crypto.encrypt('same');
    const b = crypto.encrypt('same');
    expect(a).not.toBe(b);
  });

  it('detecta adulteração do ciphertext/tag', () => {
    const crypto = new CryptoService();
    const payload = crypto.encrypt('secret');
    const [iv, tag, data] = payload.split(':');
    const tampered = `${iv}:${tag}:${Buffer.from('tampered').toString('base64')}`;
    expect(() => crypto.decrypt(tampered)).toThrow(ApiException);
    expect(() => crypto.decrypt(`${iv}:AAAA:${data}`)).toThrow(ApiException);
  });

  it('rejeita ENCRYPTION_MASTER_KEY inválida', () => {
    process.env.ENCRYPTION_MASTER_KEY = 'curta';
    expect(() => new CryptoService()).toThrow(ApiException);
  });

  it('rejeita chave UTF-8 de 32 caracteres que não é hex nem base64 de 32 bytes', () => {
    process.env.ENCRYPTION_MASTER_KEY = 'abcdefghijklmnopqrstuvwxyz123456';
    expect(() => new CryptoService()).toThrow(ApiException);
  });
});
