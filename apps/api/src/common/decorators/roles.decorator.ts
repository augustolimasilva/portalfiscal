import { SetMetadata } from '@nestjs/common';

import type { PlatformRole, TenantRole } from '../auth/auth.types';

export const ROLES_KEY = 'roles';

export const Roles = (...roles: Array<TenantRole | PlatformRole>) =>
  SetMetadata(ROLES_KEY, roles);
