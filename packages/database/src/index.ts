export { Prisma, PrismaClient } from '@prisma/client';
export {
  createRlsPrismaClient,
  withTenantTransaction,
  type RlsContext,
} from './rls-client';
