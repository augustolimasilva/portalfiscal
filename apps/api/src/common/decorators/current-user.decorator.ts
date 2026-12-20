import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type { AuthContext } from '../auth/auth.types';
import type { RequestWithCorrelation } from '../correlation-id.middleware';

export type AuthedRequest = RequestWithCorrelation & {
  user?: AuthContext;
  cookies?: Record<string, string | undefined>;
};

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const request = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!request.user) {
      throw new Error('CurrentUser usado fora de um guard de autenticação');
    }
    return request.user;
  },
);
