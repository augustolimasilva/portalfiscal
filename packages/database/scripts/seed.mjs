import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationUrl = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_PLATFORM_URL;

if (!migrationUrl) {
  console.error(
    'DATABASE_MIGRATION_URL (ou DATABASE_PLATFORM_URL) é obrigatório para o seed.',
  );
  process.exit(1);
}

const result = spawnSync(
  'pnpm',
  ['exec', 'tsx', 'prisma/seed.ts'],
  {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: migrationUrl,
    },
    stdio: 'inherit',
    shell: false,
  },
);

process.exit(result.status ?? 1);
