import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

import { ApiException } from '../errors/api.exception';
import type {
  ChallengeClaims,
  PlatformAccessClaims,
  PlatformRefreshClaims,
  TenantAccessClaims,
  TenantRefreshClaims,
} from './auth.types';

const ACCESS_TTL = '15m';
const REFRESH_TTL = '30d';
const CHALLENGE_TTL = '10m';

@Injectable()
export class TokenService {
  private requireSecret(name: string): string {
    const value = process.env[name];
    if (!value || value === 'replace_with_64_hex_chars') {
      throw new Error(`${name} is required`);
    }
    return value;
  }

  hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  generateOpaqueToken(): string {
    return randomBytes(48).toString('base64url');
  }

  signTenantAccess(claims: Omit<TenantAccessClaims, 'typ'>): string {
    const payload: TenantAccessClaims = { ...claims, typ: 'tenant_access' };
    return jwt.sign(payload, this.requireSecret('JWT_TENANT_ACCESS_SECRET'), {
      expiresIn: ACCESS_TTL,
    });
  }

  signTenantRefresh(input: {
    sub: string;
    tenantId: string;
    familyId?: string;
  }): { token: string; familyId: string; hash: string } {
    const familyId = input.familyId ?? randomUUID();
    const payload: TenantRefreshClaims = {
      typ: 'tenant_refresh',
      sub: input.sub,
      tenantId: input.tenantId,
      familyId,
    };
    const token = jwt.sign(
      payload,
      this.requireSecret('JWT_TENANT_REFRESH_SECRET'),
      { expiresIn: REFRESH_TTL, jwtid: randomUUID() },
    );
    return { token, familyId, hash: this.hashToken(token) };
  }

  signPlatformAccess(claims: Omit<PlatformAccessClaims, 'typ'>): string {
    const payload: PlatformAccessClaims = { ...claims, typ: 'platform_access' };
    return jwt.sign(payload, this.requireSecret('JWT_PLATFORM_ACCESS_SECRET'), {
      expiresIn: ACCESS_TTL,
    });
  }

  signPlatformRefresh(input: {
    sub: string;
    familyId?: string;
  }): { token: string; familyId: string; hash: string } {
    const familyId = input.familyId ?? randomUUID();
    const payload: PlatformRefreshClaims = {
      typ: 'platform_refresh',
      sub: input.sub,
      familyId,
    };
    const token = jwt.sign(
      payload,
      this.requireSecret('JWT_PLATFORM_REFRESH_SECRET'),
      { expiresIn: REFRESH_TTL, jwtid: randomUUID() },
    );
    return { token, familyId, hash: this.hashToken(token) };
  }

  signChallenge(claims: ChallengeClaims): string {
    const secret =
      claims.typ === 'tenant_2fa_challenge'
        ? this.requireSecret('JWT_TENANT_ACCESS_SECRET')
        : this.requireSecret('JWT_PLATFORM_ACCESS_SECRET');
    return jwt.sign(claims, secret, {
      expiresIn: CHALLENGE_TTL,
      jwtid: claims.jti ?? randomUUID(),
    });
  }

  totpBinding(secretEnc: string | null | undefined): string {
    return this.hashToken(secretEnc ?? '');
  }

  verifyTenantAccess(token: string): TenantAccessClaims {
    const decoded = jwt.verify(
      token,
      this.requireSecret('JWT_TENANT_ACCESS_SECRET'),
    );
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.typ !== 'tenant_access'
    ) {
      throw ApiException.unauthorized('Access token de escritório inválido');
    }
    return decoded as TenantAccessClaims;
  }

  verifyTenantRefresh(token: string): TenantRefreshClaims {
    let decoded: unknown;
    try {
      decoded = jwt.verify(
        token,
        this.requireSecret('JWT_TENANT_REFRESH_SECRET'),
      );
    } catch {
      throw ApiException.unauthorized('Refresh token de escritório inválido ou expirado');
    }
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      (decoded as TenantRefreshClaims).typ !== 'tenant_refresh'
    ) {
      throw ApiException.unauthorized('Refresh token de escritório inválido');
    }
    return decoded as TenantRefreshClaims;
  }

  verifyPlatformAccess(token: string): PlatformAccessClaims {
    const decoded = jwt.verify(
      token,
      this.requireSecret('JWT_PLATFORM_ACCESS_SECRET'),
    );
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.typ !== 'platform_access'
    ) {
      throw ApiException.unauthorized('Access token de plataforma inválido');
    }
    return decoded as PlatformAccessClaims;
  }

  verifyPlatformRefresh(token: string): PlatformRefreshClaims {
    let decoded: unknown;
    try {
      decoded = jwt.verify(
        token,
        this.requireSecret('JWT_PLATFORM_REFRESH_SECRET'),
      );
    } catch {
      throw ApiException.unauthorized(
        'Refresh token de plataforma inválido ou expirado',
      );
    }
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      (decoded as PlatformRefreshClaims).typ !== 'platform_refresh'
    ) {
      throw ApiException.unauthorized('Refresh token de plataforma inválido');
    }
    return decoded as PlatformRefreshClaims;
  }

  verifyChallenge<T extends ChallengeClaims['typ']>(
    token: string,
    expectedTyp: T,
  ): ChallengeClaims & { typ: T } {
    const secret =
      expectedTyp === 'tenant_2fa_challenge'
        ? this.requireSecret('JWT_TENANT_ACCESS_SECRET')
        : this.requireSecret('JWT_PLATFORM_ACCESS_SECRET');
    let decoded: unknown;
    try {
      decoded = jwt.verify(token, secret);
    } catch {
      throw ApiException.unauthorized('Challenge token inválido ou expirado');
    }
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      (decoded as ChallengeClaims).typ !== expectedTyp
    ) {
      throw ApiException.unauthorized('Challenge token inválido');
    }
    return decoded as ChallengeClaims & { typ: T };
  }

  tryVerifyTenantRefresh(token: string): TenantRefreshClaims | null {
    try {
      return this.verifyTenantRefresh(token);
    } catch {
      return null;
    }
  }

  tryVerifyPlatformRefresh(token: string): PlatformRefreshClaims | null {
    try {
      return this.verifyPlatformRefresh(token);
    } catch {
      return null;
    }
  }
}
