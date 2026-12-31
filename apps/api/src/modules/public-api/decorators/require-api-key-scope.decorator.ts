import { SetMetadata } from '@nestjs/common';
import type { ApiKeyScope } from '@saas-fiscal/shared';

export const API_KEY_SCOPE_KEY = 'api_key_scope';

export const RequireApiKeyScope = (scope: ApiKeyScope) =>
  SetMetadata(API_KEY_SCOPE_KEY, scope);
