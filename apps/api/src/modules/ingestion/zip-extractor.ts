import path from 'node:path';
import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

export const MAX_XMLS_PER_BATCH = 5_000;
export const MAX_ZIP_ENTRIES = 10_000;
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MiB
export const MAX_SINGLE_XML_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_COMPRESSION_RATIO = 100;

export type ExtractedXml = {
  fileName: string;
  content: Buffer;
};

function isUnsafeZipPath(name: string): boolean {
  const normalized = name.replace(/\\/g, '/');
  return (
    normalized.includes('..') ||
    path.isAbsolute(normalized) ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.includes('\0')
  );
}

function destroyStream(stream: NodeJS.ReadableStream): void {
  if (stream instanceof Readable) {
    stream.destroy();
  }
}

function inflateEntryWithLimit(
  compressed: NodeJS.ReadableStream,
  method: number,
  maxBytes: number,
  totals: { uncompressed: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    let settled = false;
    let inflater: ReturnType<typeof createInflateRaw> | null = null;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      destroyStream(compressed);
      inflater?.destroy();
      reject(error);
    };

    const onData = (chunk: Buffer) => {
      if (settled) return;
      received += chunk.length;
      totals.uncompressed += chunk.length;
      if (received > maxBytes) {
        fail(new Error('XML excede limite individual durante descompressão'));
        return;
      }
      if (totals.uncompressed > MAX_UNCOMPRESSED_BYTES) {
        fail(new Error('ZIP excede limite de descompressão'));
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, received));
    };

    compressed.on('error', (err: Error) => fail(err));

    if (method === 0) {
      compressed.on('data', onData);
      compressed.on('end', onEnd);
      return;
    }

    if (method !== 8) {
      fail(new Error(`Método de compressão ZIP não suportado: ${method}`));
      return;
    }

    inflater = createInflateRaw();
    inflater.on('data', onData);
    inflater.on('end', onEnd);
    inflater.on('error', (err: Error) => fail(err));
    compressed.pipe(inflater);
  });
}

function openCompressedStream(
  zipfile: ZipFile,
  entry: Entry,
): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(
      entry,
      { decodeFileData: false },
      (err, readStream) => {
        if (err || !readStream) {
          reject(err ?? new Error('Falha ao abrir entrada ZIP'));
          return;
        }
        resolve(readStream);
      },
    );
  });
}

/**
 * Extração segura de ZIP: zip slip, zip-bomb (headers + stream com limite)
 * e quantidade máxima de entradas/XMLs.
 */
export function extractXmlsFromZip(archive: Buffer): Promise<ExtractedXml[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(
      archive,
      { lazyEntries: true, autoClose: true, validateEntrySizes: false },
      (openErr, zipfile) => {
        if (openErr || !zipfile) {
          reject(openErr ?? new Error('ZIP inválido'));
          return;
        }

        if (zipfile.entryCount > MAX_ZIP_ENTRIES) {
          zipfile.close();
          reject(new Error(`ZIP contém mais de ${MAX_ZIP_ENTRIES} entradas`));
          return;
        }

        const result: ExtractedXml[] = [];
        const totals = { uncompressed: 0 };
        let xmlCount = 0;
        let settled = false;

        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          zipfile.close();
          reject(error);
        };

        zipfile.on('error', (err) => fail(err));
        zipfile.on('end', () => {
          if (settled) return;
          settled = true;
          if (result.length === 0) {
            reject(new Error('ZIP sem arquivos XML'));
            return;
          }
          resolve(result);
        });

        zipfile.on('entry', (entry: Entry) => {
          void (async () => {
            try {
              if (settled) return;
              const name = entry.fileName.replace(/\\/g, '/');
              if (name.endsWith('/')) {
                zipfile.readEntry();
                return;
              }
              if (isUnsafeZipPath(name)) {
                fail(new Error(`Zip slip detectado: ${entry.fileName}`));
                return;
              }
              if (!name.toLowerCase().endsWith('.xml')) {
                zipfile.readEntry();
                return;
              }

              xmlCount += 1;
              if (xmlCount > MAX_XMLS_PER_BATCH) {
                fail(new Error(`ZIP contém mais de ${MAX_XMLS_PER_BATCH} XMLs`));
                return;
              }

              const declaredSize = entry.uncompressedSize;
              const compressedSize = Math.max(entry.compressedSize, 1);
              if (declaredSize > MAX_SINGLE_XML_BYTES) {
                fail(new Error(`XML excede limite individual: ${name}`));
                return;
              }
              if (
                declaredSize > 0 &&
                declaredSize / compressedSize > MAX_COMPRESSION_RATIO
              ) {
                fail(
                  new Error(`Razão de compressão suspeita (zip bomb): ${name}`),
                );
                return;
              }
              if (
                declaredSize > 0 &&
                totals.uncompressed + declaredSize > MAX_UNCOMPRESSED_BYTES
              ) {
                fail(new Error('ZIP excede limite de descompressão'));
                return;
              }

              const stream = await openCompressedStream(zipfile, entry);
              const data = await inflateEntryWithLimit(
                stream,
                entry.compressionMethod,
                MAX_SINGLE_XML_BYTES,
                totals,
              );

              result.push({
                fileName: path.basename(name),
                content: data,
              });
              zipfile.readEntry();
            } catch (error) {
              fail(error instanceof Error ? error : new Error(String(error)));
            }
          })();
        });

        zipfile.readEntry();
      },
    );
  });
}
