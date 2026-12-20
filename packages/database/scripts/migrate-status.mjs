import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

if (!migrationUrl) {
  console.error('DATABASE_MIGRATION_URL is required for migrations (postgres owner).');
  process.exit(1);
}

const result = spawnSync(
  'pnpm',
  ['exec', 'prisma', 'migrate', 'status'],
  {
    cwd: path.resolve(root, 'packages/database'),
    env: {
      ...process.env,
      DATABASE_URL: migrationUrl,
    },
    stdio: 'inherit',
    shell: false,
  },
);

process.exit(result.status ?? 1);
