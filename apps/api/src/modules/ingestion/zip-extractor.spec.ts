import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';

import {
  extractXmlsFromZip,
  MAX_COMPRESSION_RATIO,
  MAX_SINGLE_XML_BYTES,
} from './zip-extractor';

function zipWith(files: Array<{ name: string; content: Buffer }>): Buffer {
  const zip = new AdmZip();
  for (const file of files) {
    zip.addFile(file.name, file.content);
  }
  return zip.toBuffer();
}

describe('extractXmlsFromZip', () => {
  it('extrai XML válido via stream', async () => {
    const xml = Buffer.from('<nfeSimulado><accessKey44>1</accessKey44></nfeSimulado>');
    const archive = zipWith([{ name: 'nota.xml', content: xml }]);
    const files = await extractXmlsFromZip(archive);
    expect(files).toHaveLength(1);
    expect(files[0]?.fileName).toBe('nota.xml');
    expect(files[0]?.content.equals(xml)).toBe(true);
  });

  it('rejeita zip-bomb por tamanho declarado acima do limite individual', async () => {
    const huge = Buffer.alloc(MAX_SINGLE_XML_BYTES + 1, 0x61);
    const archive = zipWith([{ name: 'bomb.xml', content: huge }]);
    await expect(extractXmlsFromZip(archive)).rejects.toThrow(
      /limite individual|zip bomb|descompress/i,
    );
  });

  it('rejeita zip-bomb por razão de compressão suspeita', async () => {
    const zeros = Buffer.alloc(Math.max(200_000, MAX_COMPRESSION_RATIO * 500), 0);
    const archive = zipWith([{ name: 'ratio.xml', content: zeros }]);
    await expect(extractXmlsFromZip(archive)).rejects.toThrow(
      /razão de compressão|zip bomb|limite/i,
    );
  });

  it('rejeita zip slip', async () => {
    const safeName = 'xxxxx/evil.xml';
    const evilName = '../../evil.xml';
    expect(safeName.length).toBe(evilName.length);
    const archive = zipWith([
      {
        name: safeName,
        content: Buffer.from('<nfeSimulado/>'),
      },
    ]);
    const patched = Buffer.from(archive);
    let offset = 0;
    const from = Buffer.from(safeName);
    const to = Buffer.from(evilName);
    while (offset <= patched.length - from.length) {
      const idx = patched.indexOf(from, offset);
      if (idx === -1) break;
      to.copy(patched, idx);
      offset = idx + to.length;
    }
    await expect(extractXmlsFromZip(patched)).rejects.toThrow(
      /Zip slip|invalid relative path|invalid characters/i,
    );
  });
});
