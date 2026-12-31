import { createHash, randomBytes } from 'node:crypto';

const BASE62 =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Prefixo canônico: `fp_live_<8 chars base62>` (16 chars). */
export const API_KEY_PREFIX_HEADER = 'fp_live_';
export const DEFAULT_API_KEY_RATE_LIMIT_RPM = 120;

function base62FromBytes(bytes: Buffer, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const b = bytes[i];
    if (b === undefined) break;
    out += BASE62[b % 62] ?? '0';
  }
  return out;
}

/**
 * Gera chave `fp_live_<id8>_<segredo43>` (CSPRNG).
 * `keyPrefix` = `fp_live_<id8>` (16 chars).
 */
export function generateApiKeyMaterial(): {
  apiKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const idPart = base62FromBytes(randomBytes(8), 8);
  const secret = randomBytes(32).toString('base64url'); // 43 chars
  const keyPrefix = `${API_KEY_PREFIX_HEADER}${idPart}`;
  const apiKey = `${keyPrefix}_${secret}`;
  return {
    apiKey,
    keyPrefix,
    keyHash: hashApiKey(apiKey),
  };
}

export function hashApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey, 'utf8').digest('hex');
}

const API_KEY_FORMAT =
  /^fp_live_[0-9A-Za-z]{8}_[A-Za-z0-9_-]{43}$/;

export function isWellFormedApiKey(value: string): boolean {
  return API_KEY_FORMAT.test(value);
}
