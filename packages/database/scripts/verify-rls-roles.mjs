/**
 * Valida roles RLS sem depender de `psql` / apt-get no runner.
 * Usa o client Prisma com DATABASE_MIGRATION_URL (owner postgres).
 *
 * Critérios:
 * - app_user presente e NOBYPASSRLS
 * - platform_user presente e BYPASSRLS
 */
import { PrismaClient } from '@prisma/client';

const migrationUrl = process.env.DATABASE_MIGRATION_URL;
if (!migrationUrl) {
  console.error('DATABASE_MIGRATION_URL is required to verify RLS roles.');
  process.exit(1);
}

const prisma = new PrismaClient({
  datasources: { db: { url: migrationUrl } },
});

async function roleBypass(rolname) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT rolbypassrls AS bypass FROM pg_roles WHERE rolname = $1`,
    rolname,
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }
  return Boolean(rows[0].bypass);
}

try {
  const appBypass = await roleBypass('app_user');
  if (appBypass === null) {
    throw new Error('role app_user ausente');
  }
  if (appBypass === true) {
    throw new Error('app_user deve ser NOBYPASSRLS');
  }

  const platformBypass = await roleBypass('platform_user');
  if (platformBypass === null) {
    throw new Error('role platform_user ausente');
  }
  if (platformBypass !== true) {
    throw new Error('platform_user deve ser BYPASSRLS');
  }

  console.log(
    'RLS roles OK: app_user=NOBYPASSRLS, platform_user=BYPASSRLS',
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
