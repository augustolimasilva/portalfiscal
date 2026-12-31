import { Module } from '@nestjs/common';

import { BillingModule } from '../billing/billing.module';
import { PlatformAuthController } from './platform-auth.controller';
import { PlatformAuthService } from './platform-auth.service';
import { TenantAuthController } from './tenant-auth.controller';
import { TenantAuthService } from './tenant-auth.service';

@Module({
  imports: [BillingModule],
  controllers: [TenantAuthController, PlatformAuthController],
  providers: [TenantAuthService, PlatformAuthService],
  exports: [TenantAuthService, PlatformAuthService],
})
export class AuthModule {}
