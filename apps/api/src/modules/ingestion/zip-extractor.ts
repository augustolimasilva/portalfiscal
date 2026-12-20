import AdmZip from 'adm-zip';
import path from 'node:path';

export const MAX_XMLS_PER_BATCH = 5_000;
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

/**
 * Extração segura de ZIP com proteção contra zip slip, zip-bomb e limites.
 */
export function extractXmlsFromZip(archive: Buffer): ExtractedXml[] {
  const zip = new AdmZip(archive);
  const entries = zip.getEntries();
  const result: ExtractedXml[] = [];
  let totalUncompressed = 0;
  let xmlCount = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName.replace(/\\/g, '/');
    if (isUnsafeZipPath(name)) {
      throw new Error(`Zip slip detectado: ${entry.entryName}`);
    }
    if (!name.toLowerCase().endsWith('.xml')) {
      continue;
    }

    xmlCount += 1;
    if (xmlCount > MAX_XMLS_PER_BATCH) {
      throw new Error(`ZIP contém mais de ${MAX_XMLS_PER_BATCH} XMLs`);
    }

    const declaredSize = entry.header.size;
    const compressedSize = Math.max(entry.header.compressedSize, 1);
    if (declaredSize > MAX_SINGLE_XML_BYTES) {
      throw new Error(`XML excede limite individual: ${name}`);
    }
    if (declaredSize / compressedSize > MAX_COMPRESSION_RATIO) {
      throw new Error(`Razão de compressão suspeita (zip bomb): ${name}`);
    }
    totalUncompressed += declaredSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP excede limite de descompressão');
    }

    const data = entry.getData();
    if (data.byteLength > MAX_SINGLE_XML_BYTES) {
      throw new Error(`XML excede limite individual: ${name}`);
    }

    result.push({ fileName: path.basename(name), content: data });
  }

  if (result.length === 0) {
    throw new Error('ZIP sem arquivos XML');
  }

  return result;
}
