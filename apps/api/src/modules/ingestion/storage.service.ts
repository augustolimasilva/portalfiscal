import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';

import { ApiException } from '../../common/errors/api.exception';

/**
 * Storage S3-compatible (MinIO/R2) com fallback local para testes/dev
 * quando STORAGE_MODE=local ou o endpoint S3 não estiver disponível.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private mode: 's3' | 'local' = 'local';
  private client: S3Client | null = null;
  private readonly bucket: string;
  private readonly localRoot: string;

  constructor() {
    this.bucket = process.env.S3_BUCKET_XMLS ?? 'fiscal-xmls';
    this.localRoot =
      process.env.LOCAL_STORAGE_ROOT ?? '/tmp/saas-fiscal-storage';
  }

  async onModuleInit(): Promise<void> {
    const forced = (process.env.STORAGE_MODE ?? '').toLowerCase();
    if (forced === 'local') {
      this.mode = 'local';
      await mkdir(this.localRoot, { recursive: true });
      this.logger.log(`Storage local em ${this.localRoot}`);
      return;
    }

    const endpoint = process.env.S3_ENDPOINT;
    if (!endpoint) {
      this.mode = 'local';
      await mkdir(this.localRoot, { recursive: true });
      return;
    }

    this.client = new S3Client({
      region: process.env.S3_REGION ?? 'us-east-1',
      endpoint,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
      },
    });

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.mode = 's3';
      this.logger.log(`Storage S3 bucket=${this.bucket} endpoint=${endpoint}`);
    } catch {
      try {
        await this.client.send(
          new CreateBucketCommand({ Bucket: this.bucket }),
        );
        this.mode = 's3';
      } catch (error) {
        this.logger.warn(
          `S3 indisponível, usando storage local: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        this.mode = 'local';
        this.client = null;
        await mkdir(this.localRoot, { recursive: true });
      }
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<string> {
    this.assertSafeObjectKey(key);
    if (this.mode === 's3' && this.client) {
      try {
        await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
          }),
        );
        return key;
      } catch (error) {
        throw new ApiException(
          ErrorCodes.STORAGE_ERROR,
          'Falha ao gravar objeto no storage',
          HttpStatus.BAD_GATEWAY,
          { key, cause: error instanceof Error ? error.message : String(error) },
        );
      }
    }

    const full = this.resolveLocalPath(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
    return key;
  }

  async getObject(key: string): Promise<Buffer> {
    this.assertSafeObjectKey(key);
    if (this.mode === 's3' && this.client) {
      try {
        const result = await this.client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        );
        const bytes = await result.Body?.transformToByteArray();
        if (!bytes) {
          throw new Error('Objeto vazio');
        }
        return Buffer.from(bytes);
      } catch (error) {
        throw new ApiException(
          ErrorCodes.STORAGE_ERROR,
          'Falha ao ler objeto do storage',
          HttpStatus.BAD_GATEWAY,
          { key, cause: error instanceof Error ? error.message : String(error) },
        );
      }
    }

    const full = this.resolveLocalPath(key);
    return readFile(full);
  }

  getMode(): 's3' | 'local' {
    return this.mode;
  }

  /**
   * Confere se o objeto existe no storage.
   * Ausência → `false`. Falha de infraestrutura → `STORAGE_ERROR` (502).
   */
  async objectExists(key: string): Promise<boolean> {
    this.assertSafeObjectKey(key);
    if (this.mode === 's3' && this.client) {
      try {
        await this.client.send(
          new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        );
        return true;
      } catch (error) {
        if (isS3NotFoundError(error)) {
          return false;
        }
        throw new ApiException(
          ErrorCodes.STORAGE_ERROR,
          'Falha ao conferir objeto no storage',
          HttpStatus.BAD_GATEWAY,
          { key, cause: error instanceof Error ? error.message : String(error) },
        );
      }
    }

    const full = this.resolveLocalPath(key);
    try {
      await access(full, fsConstants.R_OK);
      return true;
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return false;
      }
      throw new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Falha ao conferir objeto no storage',
        HttpStatus.BAD_GATEWAY,
        { key, cause: error instanceof Error ? error.message : String(error) },
      );
    }
  }

  /**
   * URL pré-assinada (S3) ou data-URL local com validade lógica de `expiresInSeconds`.
   * Em modo local retorna um identificador `local://` + path (testes/dev).
   */
  async getPresignedDownloadUrl(
    key: string,
    expiresInSeconds = 300,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    this.assertSafeObjectKey(key);
    if (this.mode === 's3' && this.client) {
      try {
        const command = new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        });
        const url = await getSignedUrl(this.client, command, {
          expiresIn: expiresInSeconds,
        });
        return { url, expiresInSeconds };
      } catch (error) {
        throw new ApiException(
          ErrorCodes.STORAGE_ERROR,
          'Falha ao gerar URL pré-assinada',
          HttpStatus.BAD_GATEWAY,
          { key, cause: error instanceof Error ? error.message : String(error) },
        );
      }
    }

    // Local/dev: URL sintética — o download real usa getObject no handler se necessário.
    return {
      url: `local://${this.bucket}/${key}?expires=${expiresInSeconds}`,
      expiresInSeconds,
    };
  }

  private assertSafeObjectKey(key: string): void {
    const normalized = key.replace(/\\/g, '/');
    const tenantPrefixed =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\//i.test(
        normalized,
      );
    if (
      !normalized ||
      normalized.includes('\0') ||
      normalized.includes('..') ||
      normalized.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalized) ||
      !tenantPrefixed
    ) {
      throw new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Chave de storage inválida',
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
  }

  private resolveLocalPath(key: string): string {
    const rootDir = path.resolve(this.localRoot, this.bucket);
    const resolved = path.resolve(rootDir, key);
    if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
      throw new ApiException(
        ErrorCodes.STORAGE_ERROR,
        'Chave de storage fora do diretório permitido',
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
    return resolved;
  }
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error;
}

function isS3NotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const code = record.name ?? record.Code;
  if (code === 'NotFound' || code === 'NoSuchKey' || code === '404') {
    return true;
  }
  return record.$metadata?.httpStatusCode === 404;
}
