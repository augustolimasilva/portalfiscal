import { Injectable } from '@nestjs/common';
import { generateSecret, generateURI, verifySync } from 'otplib';

import { CryptoService } from '../crypto/crypto.service';

@Injectable()
export class TotpService {
  constructor(private readonly crypto: CryptoService) {}

  generateSecret(): string {
    return generateSecret();
  }

  buildOtpAuthUri(input: {
    secret: string;
    accountName: string;
  }): string {
    const issuer = process.env.TOTP_ISSUER ?? 'FiscoPulse';
    return generateURI({
      issuer,
      label: input.accountName,
      secret: input.secret,
    });
  }

  encryptSecret(secret: string): string {
    return this.crypto.encrypt(secret);
  }

  decryptSecret(secretEnc: string): string {
    return this.crypto.decrypt(secretEnc);
  }

  verify(secret: string, code: string): boolean {
    const result = verifySync({
      secret,
      token: code,
      epochTolerance: 1,
    });
    return result.valid;
  }
}
