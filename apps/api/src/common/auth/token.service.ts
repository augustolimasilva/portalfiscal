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
const JWT_ALGORITHMS: jwt.Algorithm[] = ['HS256'];

@Injectable()
export class TokenService {
  private requireSecret(name: string): string {
    const value = process.env[name];
    if (!value || value === 'replace_with_64_hex_chars') {
      throw new Error(`${name} is required`);
    }
    return value;
  }

  private verifyJwt(token: string, secret: string, invalidMessage: string): jwt.JwtPayload {
    try {
      const decoded = jwt.verify(token, secret, {
        algorithms: JWT_ALGORITHMS,
      });
      if (typeof decoded !== 'object' || decoded === null) {
        throw ApiException.unauthorized(invalidMessage);
      }
      return decoded as jwt.JwtPayload;
    } catch (error) {
      if (error instanceof ApiException) {
        throw error;
      }
      throw ApiException.unauthorized(invalidMessage);
    }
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
      algorithm: 'HS256',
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
      { algorithm: 'HS256', expiresIn: REFRESH_TTL, jwtid: randomUUID() },
    );
    return { token, familyId, hash: this.hashToken(token) };
  }

  signPlatformAccess(claims: Omit<PlatformAccessClaims, 'typ'>): string {
    const payload: PlatformAccessClaims = { ...claims, typ: 'platform_access' };
    return jwt.sign(payload, this.requireSecret('JWT_PLATFORM_ACCESS_SECRET'), {
      algorithm: 'HS256',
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
      { algorithm: 'HS256', expiresIn: REFRESH_TTL, jwtid: randomUUID() },
    );
    return { token, familyId, hash: this.hashToken(token) };
  }

  signChallenge(claims: ChallengeClaims): string {
    const secret =
      claims.typ === 'tenant_2fa_challenge'
        ? this.requireSecret('JWT_TENANT_ACCESS_SECRET')
        : this.requireSecret('JWT_PLATFORM_ACCESS_SECRET');
    return jwt.sign(claims, secret, {
      algorithm: 'HS256',
      expiresIn: CHALLENGE_TTL,
      jwtid: claims.jti ?? randomUUID(),
    });
  }

  totpBinding(secretEnc: string | null | undefined): string {
    return this.hashToken(secretEnc ?? '');
  }

  verifyTenantAccess(token: string): TenantAccessClaims {
    const decoded = this.verifyJwt(
      token,
      this.requireSecret('JWT_TENANT_ACCESS_SECRET'),
      'Access token de escritório inválido ou expirado',
    );
    if (decoded.typ !== 'tenant_access') {
      throw ApiException.unauthorized('Access token de escritório inválido');
    }
    return decoded as unknown as TenantAccessClaims;
  }

  verifyTenantRefresh(token: string): TenantRefreshClaims {
    const decoded = this.verifyJwt(
      token,
      this.requireSecret('JWT_TENANT_REFRESH_SECRET'),
      'Refresh token de escritório inválido ou expirado',
    );
    if (decoded.typ !== 'tenant_refresh') {
      throw ApiException.unauthorized('Refresh token de escritório inválido');
    }
    return decoded as unknown as TenantRefreshClaims;
  }

  verifyPlatformAccess(token: string): PlatformAccessClaims {
    const decoded = this.verifyJwt(
      token,
      this.requireSecret('JWT_PLATFORM_ACCESS_SECRET'),
      'Access token de plataforma inválido ou expirado',
    );
    if (decoded.typ !== 'platform_access') {
      throw ApiException.unauthorized('Access token de plataforma inválido');
    }
    return decoded as unknown as PlatformAccessClaims;
  }

  verifyPlatformRefresh(token: string): PlatformRefreshClaims {
    const decoded = this.verifyJwt(
      token,
      this.requireSecret('JWT_PLATFORM_REFRESH_SECRET'),
      'Refresh token de plataforma inválido ou expirado',
    );
    if (decoded.typ !== 'platform_refresh') {
      throw ApiException.unauthorized('Refresh token de plataforma inválido');
    }
    return decoded as unknown as PlatformRefreshClaims;
  }

  verifyChallenge<T extends ChallengeClaims['typ']>(
    token: string,
    expectedTyp: T,
  ): ChallengeClaims & { typ: T; jti: string } {
    const secret =
      expectedTyp === 'tenant_2fa_challenge'
        ? this.requireSecret('JWT_TENANT_ACCESS_SECRET')
        : this.requireSecret('JWT_PLATFORM_ACCESS_SECRET');
    const decoded = this.verifyJwt(
      token,
      secret,
      'Challenge token inválido ou expirado',
    );
    if (decoded.typ !== expectedTyp) {
      throw ApiException.unauthorized('Challenge token inválido');
    }
    const jti =
      typeof decoded.jti === 'string' && decoded.jti.length > 0
        ? decoded.jti
        : undefined;
    if (!jti) {
      throw ApiException.unauthorized('Challenge token sem jti');
    }
    return {
      ...(decoded as unknown as ChallengeClaims & { typ: T }),
      jti,
    };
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
