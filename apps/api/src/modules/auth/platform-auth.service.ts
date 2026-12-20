import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type {
  LoginPlatformRequest,
  Verify2faRequest,
} from '@saas-fiscal/shared';
import type { Response } from 'express';

import {
  clearPlatformAuthCookies,
  setPlatformAuthCookies,
} from '../../common/auth/auth-cookies';
import type {
  PlatformAuthContext,
  PlatformRole,
} from '../../common/auth/auth.types';
import { ChallengeJtiStore } from '../../common/auth/challenge-jti.store';
import { PasswordService } from '../../common/auth/password.service';
import { TokenService } from '../../common/auth/token.service';
import { TotpService } from '../../common/auth/totp.service';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly totp: TotpService,
    private readonly auditLog: AuditLogService,
    private readonly challengeJtiStore: ChallengeJtiStore,
  ) {}

  async login(
    input: LoginPlatformRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const email = input.email.trim().toLowerCase();
    const user = await this.platformPrisma.platformUser.findUnique({
      where: { email },
    });

    const fail = async () => {
      await this.auditLog.append({
        actorType: 'PLATFORM_USER',
        actorId: email,
        action: 'LOGIN_FAILURE',
        payloadJson: { email },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        usePlatformClient: true,
      });
      throw ApiException.unauthorized(
        'Credenciais inválidas',
        ErrorCodes.AUTH_INVALID_CREDENTIALS,
      );
    };

    if (!user || !user.active) {
      await fail();
      return;
    }

    const valid = await this.passwords.verify(user.passwordHash, input.password);
    if (!valid) {
      await fail();
      return;
    }

    if (!user.totpEnabled || !user.totpSecretEnc) {
      const challengeToken = this.tokens.signChallenge({
        typ: 'platform_2fa_setup',
        sub: user.id,
        email: user.email,
        role: user.role,
        totpBinding: this.tokens.totpBinding(user.totpSecretEnc),
      });
      return {
        requires2faSetup: true as const,
        requires2fa: true as const,
        challengeToken,
      };
    }

    const challengeToken = this.tokens.signChallenge({
      typ: 'platform_2fa_challenge',
      sub: user.id,
      email: user.email,
      role: user.role,
      totpBinding: this.tokens.totpBinding(user.totpSecretEnc),
    });

    return {
      requires2faSetup: false as const,
      requires2fa: true as const,
      challengeToken,
    };
  }

  async setup2fa(input: { challengeToken: string }) {
    const challenge = this.tokens.verifyChallenge(
      input.challengeToken,
      'platform_2fa_setup',
    );

    const user = await this.platformPrisma.platformUser.findUnique({
      where: { id: challenge.sub },
    });
    if (!user || !user.active) {
      throw ApiException.unauthorized();
    }

    if (user.totpEnabled) {
      throw new ApiException(
        ErrorCodes.AUTH_TOTP_ALREADY_ENABLED,
        '2FA já está ativo para este usuário; setup recusado',
        HttpStatus.CONFLICT,
      );
    }

    const expectedBinding = this.tokens.totpBinding(user.totpSecretEnc);
    if (challenge.totpBinding && challenge.totpBinding !== expectedBinding) {
      throw new ApiException(
        ErrorCodes.AUTH_CHALLENGE_REUSED,
        'Challenge de setup 2FA inválido ou já utilizado',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const secret = this.totp.generateSecret();
    const totpSecretEnc = this.totp.encryptSecret(secret);
    await this.platformPrisma.platformUser.update({
      where: { id: user.id },
      data: { totpSecretEnc, totpEnabled: false },
    });

    const otpauthUrl = this.totp.buildOtpAuthUri({
      secret,
      accountName: user.email,
    });

    const challengeToken = this.tokens.signChallenge({
      typ: 'platform_2fa_challenge',
      sub: user.id,
      email: user.email,
      role: user.role,
      totpBinding: this.tokens.totpBinding(totpSecretEnc),
    });

    return {
      otpauthUrl,
      // Segredo em claro só nesta resposta de setup, nunca em audit/logs.
      secret,
      challengeToken,
    };
  }

  async verify2fa(
    input: Verify2faRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    const challenge = this.tokens.verifyChallenge(
      input.challengeToken,
      'platform_2fa_challenge',
    );

    const user = await this.platformPrisma.platformUser.findUnique({
      where: { id: challenge.sub },
    });
    if (!user?.active || !user.totpSecretEnc) {
      throw new ApiException(
        ErrorCodes.AUTH_TOTP_NOT_SETUP,
        '2FA não configurado',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      challenge.totpBinding &&
      challenge.totpBinding !== this.tokens.totpBinding(user.totpSecretEnc)
    ) {
      throw new ApiException(
        ErrorCodes.AUTH_CHALLENGE_REUSED,
        'Challenge 2FA inválido ou já utilizado',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const secret = this.totp.decryptSecret(user.totpSecretEnc);
    if (!this.totp.verify(secret, input.code)) {
      await this.auditLog.append({
        actorType: 'PLATFORM_USER',
        actorId: user.id,
        action: 'LOGIN_FAILURE',
        payloadJson: { reason: 'invalid_totp' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        usePlatformClient: true,
      });
      throw new ApiException(
        ErrorCodes.AUTH_TOTP_INVALID,
        'Código 2FA inválido',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const consumed = await this.challengeJtiStore.consume(challenge.jti);
    if (!consumed) {
      throw new ApiException(
        ErrorCodes.AUTH_CHALLENGE_REUSED,
        'Challenge 2FA inválido ou já utilizado',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!user.totpEnabled) {
      await this.platformPrisma.platformUser.update({
        where: { id: user.id },
        data: { totpEnabled: true },
      });
    }

    await this.issuePlatformSession({
      userId: user.id,
      role: user.role,
      email: user.email,
      res,
    });

    await this.platformPrisma.platformUser.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await this.auditLog.append({
      actorType: 'PLATFORM_USER',
      actorId: user.id,
      action: 'LOGIN_SUCCESS',
      payloadJson: { via: '2fa' },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      usePlatformClient: true,
    });

    return { ok: true };
  }

  async refresh(
    refreshToken: string | undefined,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    res: Response,
  ) {
    if (!refreshToken) {
      throw ApiException.unauthorized('Refresh token ausente');
    }

    const hash = this.tokens.hashToken(refreshToken);
    const user = await this.platformPrisma.platformUser.findFirst({
      where: { refreshTokenHash: hash, active: true },
    });

    if (user) {
      try {
        const claims = this.tokens.verifyPlatformRefresh(refreshToken);
        await this.issuePlatformSession({
          userId: user.id,
          role: user.role,
          email: user.email,
          res,
          familyId: claims.familyId,
        });
        return { rotated: true };
      } catch {
        clearPlatformAuthCookies(res);
        throw new ApiException(
          ErrorCodes.AUTH_REFRESH_INVALID,
          'Refresh token inválido ou expirado',
          HttpStatus.UNAUTHORIZED,
        );
      }
    }

    const reused = this.tokens.tryVerifyPlatformRefresh(refreshToken);
    if (reused) {
      await this.platformPrisma.platformUser.update({
        where: { id: reused.sub },
        data: { refreshTokenHash: null },
      });
      clearPlatformAuthCookies(res);
      await this.auditLog.append({
        actorType: 'PLATFORM_USER',
        actorId: reused.sub,
        action: 'REFRESH_REUSE_DETECTED',
        payloadJson: { familyId: reused.familyId },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        usePlatformClient: true,
      });
      throw new ApiException(
        ErrorCodes.AUTH_REFRESH_REUSE_DETECTED,
        'Reuso de refresh token detectado; sessão revogada',
        HttpStatus.UNAUTHORIZED,
      );
    }

    clearPlatformAuthCookies(res);
    throw new ApiException(
      ErrorCodes.AUTH_REFRESH_INVALID,
      'Refresh token inválido ou expirado',
      HttpStatus.UNAUTHORIZED,
    );
  }

  async logout(user: PlatformAuthContext, res: Response) {
    await this.platformPrisma.platformUser.update({
      where: { id: user.userId },
      data: { refreshTokenHash: null },
    });
    clearPlatformAuthCookies(res);
    return { ok: true };
  }

  async me(user: PlatformAuthContext) {
    const dbUser = await this.platformPrisma.platformUser.findUnique({
      where: { id: user.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        totpEnabled: true,
        lastLoginAt: true,
      },
    });
    if (!dbUser) {
      throw ApiException.unauthorized();
    }
    return { user: dbUser };
  }

  private async issuePlatformSession(input: {
    userId: string;
    role: PlatformRole;
    email: string;
    res: Response;
    familyId?: string;
  }) {
    const accessToken = this.tokens.signPlatformAccess({
      sub: input.userId,
      role: input.role,
      email: input.email,
      totpVerified: true,
    });
    const refresh = this.tokens.signPlatformRefresh({
      sub: input.userId,
      familyId: input.familyId,
    });

    await this.platformPrisma.platformUser.update({
      where: { id: input.userId },
      data: { refreshTokenHash: refresh.hash },
    });

    setPlatformAuthCookies(input.res, {
      accessToken,
      refreshToken: refresh.token,
    });
  }
}
