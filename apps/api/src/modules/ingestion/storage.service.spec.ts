import { chmod, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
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

  it('objectExists em falha de FS devolve 502 sem cause/key no envelope (O1)', async () => {
    const key = `${TENANT}/client/2026-01/reports/denied.pdf`;
    const fullDir = path.join(root, 'fiscal-xmls', TENANT, 'client', '2026-01', 'reports');
    await mkdir(fullDir, { recursive: true });
    const fullFile = path.join(fullDir, 'denied.pdf');
    await writeFile(fullFile, '%PDF');
    await chmod(fullDir, 0o000);
    try {
      await storage.objectExists(key);
      expect.unreachable('deveria falhar com STORAGE_ERROR');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      const apiError = error as ApiException;
      expect(apiError.code).toBe('STORAGE_ERROR');
      expect(apiError.getStatus()).toBe(502);
      expect(apiError.details).toBeUndefined();
      const payload = apiError.getResponse() as {
        code?: string;
        details?: unknown;
      };
      expect(payload.details).toBeUndefined();
      expect(JSON.stringify(payload)).not.toContain(fullFile);
      expect(JSON.stringify(payload)).not.toContain('EACCES');
    } finally {
      await chmod(fullDir, 0o755);
    }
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
