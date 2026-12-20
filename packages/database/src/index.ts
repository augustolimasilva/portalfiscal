export { Prisma, PrismaClient } from '@prisma/client';
export {
  createRlsPrismaClient,
  withPlatformAdminTransaction,
  withTenantTransaction,
  type RlsContext,
} from './rls-client';
