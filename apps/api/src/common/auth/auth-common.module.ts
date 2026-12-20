import { Global, Module } from '@nestjs/common';

import { ClientScopeGuard } from '../guards/client-scope.guard';
import { PlatformAuthGuard } from '../guards/platform-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { TenantAuthGuard } from '../guards/tenant-auth.guard';
import { ChallengeJtiStore } from './challenge-jti.store';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import { TotpService } from './totp.service';

@Global()
@Module({
  providers: [
    PasswordService,
    TokenService,
    TotpService,
    ChallengeJtiStore,
    TenantAuthGuard,
    PlatformAuthGuard,
    RolesGuard,
    ClientScopeGuard,
  ],
  exports: [
    PasswordService,
    TokenService,
    TotpService,
    ChallengeJtiStore,
    TenantAuthGuard,
    PlatformAuthGuard,
    RolesGuard,
    ClientScopeGuard,
  ],
})
export class AuthCommonModule {}
