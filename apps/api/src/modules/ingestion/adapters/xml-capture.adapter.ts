export type CaptureDocType = 'NFE' | 'NFCE' | 'NFSE';

export type CaptureProvider =
  | 'SIEG'
  | 'QIVE'
  | 'FOCUS_NFE'
  | 'NUVEM_FISCAL';

export type CapturedDocument = {
  accessKey44: string;
  docType: CaptureDocType;
  xmlUtf8: string;
  issuedAt: string;
};

export type FetchSinceCursorResult = {
  documents: CapturedDocument[];
  nextNsu: string | null;
  hasMore: boolean;
};

/**
 * Interface oficial (docs/03 §6) para captura automática de XMLs.
 */
export interface XmlCaptureAdapter {
  readonly provider: CaptureProvider;
  testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }>;
  fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult>;
}
