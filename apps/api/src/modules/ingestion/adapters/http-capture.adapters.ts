import type {
  CaptureProvider,
  FetchSinceCursorResult,
  XmlCaptureAdapter,
} from './xml-capture.adapter';

/**
 * Adaptadores HTTP dos provedores reais.
 * Em `CAPTURE_ADAPTER_MODE=mock` (padrão em teste) o registry usa MockCaptureAdapter.
 * Aqui ficam stubs que exigem URL/token e nunca logam segredos.
 */
abstract class BaseHttpCaptureAdapter implements XmlCaptureAdapter {
  abstract readonly provider: CaptureProvider;

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    const baseUrl = decryptedCredentials.baseUrl ?? decryptedCredentials.apiUrl;
    const token =
      decryptedCredentials.apiKey ??
      decryptedCredentials.token ??
      decryptedCredentials.accessToken;
    if (!baseUrl || !token) {
      return { ok: false, message: 'Credenciais incompletas' };
    }
    // Sem chamada externa neste stub — validação estrutural apenas.
    // Implementação live consultará o health do provedor.
    return { ok: true, message: `${this.provider} credentials shape OK` };
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    void input;
    throw new Error(
      `${this.provider}: captura live desabilitada neste ambiente; use CAPTURE_ADAPTER_MODE=mock`,
    );
  }
}

export class SiegCaptureAdapter extends BaseHttpCaptureAdapter {
  readonly provider = 'SIEG' as const;
}

export class QiveCaptureAdapter extends BaseHttpCaptureAdapter {
  readonly provider = 'QIVE' as const;
}

export class FocusNfeCaptureAdapter extends BaseHttpCaptureAdapter {
  readonly provider = 'FOCUS_NFE' as const;
}

export class NuvemFiscalCaptureAdapter extends BaseHttpCaptureAdapter {
  readonly provider = 'NUVEM_FISCAL' as const;
}
