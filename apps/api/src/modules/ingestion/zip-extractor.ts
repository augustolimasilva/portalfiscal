import AdmZip from 'adm-zip';
import path from 'node:path';

export const MAX_XMLS_PER_BATCH = 5_000;
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MiB
export const MAX_SINGLE_XML_BYTES = 10 * 1024 * 1024; // 10 MiB

export type ExtractedXml = {
  fileName: string;
  content: Buffer;
};

/**
 * Extração segura de ZIP com proteção contra zip slip e limites de tamanho/qtde.
 */
export function extractXmlsFromZip(archive: Buffer): ExtractedXml[] {
  const zip = new AdmZip(archive);
  const entries = zip.getEntries();
  const result: ExtractedXml[] = [];
  let totalUncompressed = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName.replace(/\\/g, '/');
    if (name.includes('..') || path.isAbsolute(name)) {
      throw new Error(`Zip slip detectado: ${entry.entryName}`);
    }
    if (!name.toLowerCase().endsWith('.xml')) {
      continue;
    }

    const data = entry.getData();
    if (data.byteLength > MAX_SINGLE_XML_BYTES) {
      throw new Error(`XML excede limite individual: ${name}`);
    }
    totalUncompressed += data.byteLength;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP excede limite de descompressão');
    }

    result.push({ fileName: path.basename(name), content: data });
    if (result.length > MAX_XMLS_PER_BATCH) {
      throw new Error(`ZIP contém mais de ${MAX_XMLS_PER_BATCH} XMLs`);
    }
  }

  if (result.length === 0) {
    throw new Error('ZIP sem arquivos XML');
  }

  return result;
}
