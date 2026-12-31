import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { StorageService } from './storage.service';

const TENANT = '11111111-1111-4111-8111-111111111111';

describe('StorageService confinamento', () => {
  const previousRoot = process.env.LOCAL_STORAGE_ROOT;
  const previousMode = process.env.STORAGE_MODE;
  let root: string;
  let storage: StorageService;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'fiscal-storage-'));
    process.env.LOCAL_STORAGE_ROOT = root;
    process.env.STORAGE_MODE = 'local';
    storage = new StorageService();
    await storage.onModuleInit();
  });

  afterEach(() => {
    process.env.LOCAL_STORAGE_ROOT = previousRoot;
    process.env.STORAGE_MODE = previousMode;
  });

  it('grava objeto com prefixo de tenant dentro da raiz local', async () => {
    const key = `${TENANT}/client/2026-01/batch/archive.xml`;
    await storage.putObject(key, Buffer.from('<ok/>'), 'application/xml');
    const body = await storage.getObject(key);
    expect(body.toString()).toBe('<ok/>');
    const stored = await readFile(
      path.join(root, 'fiscal-xmls', key),
    );
    expect(stored.toString()).toBe('<ok/>');
  });

  it('objectExists retorna true/false sem inventar arquivo', async () => {
    const key = `${TENANT}/client/2026-01/reports/demo.pdf`;
    expect(await storage.objectExists(key)).toBe(false);
    await storage.putObject(key, Buffer.from('%PDF'), 'application/pdf');
    expect(await storage.objectExists(key)).toBe(true);
  });

  it('rejeita path traversal e chave sem prefixo de tenant', async () => {
    await expect(
      storage.putObject(
        `${TENANT}/../../../../tmp/escape.xml`,
        Buffer.from('x'),
        'application/xml',
      ),
    ).rejects.toThrow();
    await expect(
      storage.putObject('../escape.xml', Buffer.from('x'), 'application/xml'),
    ).rejects.toThrow();
    await expect(
      storage.putObject(
        '/tmp/escape.xml',
        Buffer.from('x'),
        'application/xml',
      ),
    ).rejects.toThrow();
    await expect(
      storage.putObject(
        `${TENANT}/foo\0.xml`,
        Buffer.from('x'),
        'application/xml',
      ),
    ).rejects.toThrow();
  });
});
