import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Serializa `prisma generate` entre tasks Turbo concorrentes
 * (build + typecheck + lint). Duas gerações simultâneas apagam o client
 * enquanto o TypeScript resolve `@prisma/client`.
 *
 * O lock grava o PID do dono: só o dono remove; lock órfão (PID morto)
 * ou mais velho que STALE_MS (< TIMEOUT_MS) é descartado.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockDir = join(root, '.prisma-generate.lock');
const lockPidFile = join(lockDir, 'pid');
const STALE_MS = 60_000;
const WAIT_MS = 150;
const TIMEOUT_MS = 120_000;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLockPid() {
  try {
    const raw = readFileSync(lockPidFile, 'utf8').trim();
    const pid = Number(raw);
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

function tryRemoveStaleLock() {
  const ownerPid = readLockPid();
  if (ownerPid != null && isPidAlive(ownerPid)) {
    try {
      const age = Date.now() - statSync(lockDir).mtimeMs;
      if (age <= STALE_MS) return false;
    } catch {
      return false;
    }
  }
  // PID morto, ausente, ou lock mais velho que STALE_MS.
  rmSync(lockDir, { recursive: true, force: true });
  return true;
}

function acquireLock() {
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(lockPidFile, String(process.pid), 'utf8');
      return;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      tryRemoveStaleLock();
      if (Date.now() > deadline) {
        console.error('Timeout aguardando lock do prisma generate');
        process.exit(1);
      }
      sleep(WAIT_MS);
    }
  }
}

function releaseLock() {
  const ownerPid = readLockPid();
  if (ownerPid !== process.pid) {
    return;
  }
  rmSync(lockDir, { recursive: true, force: true });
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
  releaseLock();
}
process.exit(status);
