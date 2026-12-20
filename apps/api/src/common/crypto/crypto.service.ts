import { Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { ApiException } from '../errors/api.exception';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/**
 * AES-256-GCM com IV aleatório de 12 bytes e AuthTag de 16 bytes.
 * Formato persistido: `iv:authTag:ciphertext` (cada parte em base64).
 */
@Injectable()
export class CryptoService {
  private readonly key: Buffer;

  constructor() {
    this.key = CryptoService.parseMasterKey(
      process.env.ENCRYPTION_MASTER_KEY,
    );
  }

  static parseMasterKey(raw: string | undefined): Buffer {
    if (!raw || raw === 'replace_with_64_hex_chars') {
      throw new ApiException(
        ErrorCodes.CRYPTO_INVALID_KEY,
        'ENCRYPTION_MASTER_KEY inválida ou ausente',
        500,
      );
    }

    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }

    if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw) && raw.length % 4 === 0) {
      const asBase64 = Buffer.from(raw, 'base64');
      if (asBase64.length === KEY_LENGTH) {
        return asBase64;
      }
    }

    throw new ApiException(
      ErrorCodes.CRYPTO_INVALID_KEY,
      'ENCRYPTION_MASTER_KEY deve ter 32 bytes (64 hex chars ou base64 estrito)',
      500,
    );
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return [
      iv.toString('base64'),
      authTag.toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 3) {
      throw new ApiException(
        ErrorCodes.CRYPTO_DECRYPT_FAILED,
        'Payload criptografado inválido',
        400,
      );
    }

    const [ivB64, tagB64, dataB64] = parts;
    // Ciphertext pode ser string vazia (plaintext ""), mas IV e AuthTag são obrigatórios.
    if (
      ivB64 === undefined ||
      tagB64 === undefined ||
      dataB64 === undefined ||
      ivB64.length === 0 ||
      tagB64.length === 0
    ) {
      throw new ApiException(
        ErrorCodes.CRYPTO_DECRYPT_FAILED,
        'Payload criptografado inválido',
        400,
      );
    }

    try {
      const iv = Buffer.from(ivB64, 'base64');
      const authTag = Buffer.from(tagB64, 'base64');
      const ciphertext = Buffer.from(dataB64, 'base64');

      if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
        throw new Error('invalid iv/tag length');
      }

      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return plaintext.toString('utf8');
    } catch {
      throw new ApiException(
        ErrorCodes.CRYPTO_DECRYPT_FAILED,
        'Falha ao descriptografar payload (adulteração ou chave incorreta)',
        400,
      );
    }
  }
}
