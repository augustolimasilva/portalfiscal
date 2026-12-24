import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Serializa `prisma generate` entre tasks Turbo concorrentes
 * (build + typecheck + lint). Duas gerações simultâneas apagam o client
 * enquanto o TypeScript resolve `@prisma/client`.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockDir = join(root, '.prisma-generate.lock');
const STALE_MS = 120_000;
const WAIT_MS = 150;
const TIMEOUT_MS = 120_000;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireLock() {
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    try {
      mkdirSync(lockDir);
      return;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      try {
        const age = Date.now() - statSync(lockDir).mtimeMs;
        if (age > STALE_MS) {
          rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        // lock sumiu entre o EEXIST e o stat
      }
      if (Date.now() > deadline) {
        console.error('Timeout aguardando lock do prisma generate');
        process.exit(1);
      }
      sleep(WAIT_MS);
    }
  }
}

acquireLock();
let status = 1;
try {
  const result = spawnSync('pnpm', ['exec', 'prisma', 'generate'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  status = result.status ?? 1;
} finally {
  rmSync(lockDir, { recursive: true, force: true });
}
process.exit(status);
