import { Module } from '@nestjs/common';

import { SecurityPlaceholdersController } from './security-placeholders.controller';

@Module({
  controllers: [SecurityPlaceholdersController],
})
export class SecurityPlaceholdersModule {}
