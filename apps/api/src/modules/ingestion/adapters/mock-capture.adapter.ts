import type {
  CaptureProvider,
  FetchSinceCursorResult,
  XmlCaptureAdapter,
} from './xml-capture.adapter';

/**
 * Adaptador mock para testes — sem chamadas externas.
 * Credenciais com `mode=fail` simulam falha de conexão.
 */
export class MockCaptureAdapter implements XmlCaptureAdapter {
  constructor(readonly provider: CaptureProvider) {}

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    if (decryptedCredentials.mode === 'fail') {
      return { ok: false, message: 'Mock connection failed' };
    }
    return { ok: true, message: 'Mock OK' };
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    if (input.credentials.mode === 'fail') {
      throw new Error('Mock capture failed');
    }

    const start = Number(input.lastNsu ?? '0');
    const count = Math.min(
      input.limit,
      Number(input.credentials.mockDocs ?? '0'),
    );
    if (count <= 0) {
      return { documents: [], nextNsu: input.lastNsu, hasMore: false };
    }

    const documents = Array.from({ length: count }, (_, i) => {
      const nsu = start + i + 1;
      const accessKey44 = buildMockKey(input.cnpj, nsu);
      return {
        accessKey44,
        docType: 'NFE' as const,
        xmlUtf8: `<nfeProc><chNFe>${accessKey44}</chNFe><NSU>${nsu}</NSU></nfeProc>`,
        issuedAt: new Date().toISOString(),
      };
    });

    const nextNsu = String(start + count);
    return {
      documents,
      nextNsu,
      hasMore: false,
    };
  }
}

function buildMockKey(cnpj: string, nsu: number): string {
  const digits = cnpj.replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const seq = String(nsu).padStart(9, '0').slice(-9);
  const body = `352512${digits}55001${seq}112345678`;
  return `${body}0`.slice(0, 44);
}
