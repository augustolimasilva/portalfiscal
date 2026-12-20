import { HttpStatus } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { createHash } from 'node:crypto';

import { ApiException } from '../../../common/errors/api.exception';
import type {
  CatalogRow,
  CatalogTablesPayload,
  FiscalEnginePort,
  RegimeGeralItemInput,
  RegimeGeralOptions,
  RegimeGeralResult,
  RtcVersionInfo,
  SimplesNacionalInput,
  SimplesNacionalResult,
  XsdValidationResult,
} from '../fiscal-engine.types';

/**
 * Paths reais da API oficial da Calculadora RTC (conforme escopo Sprint 2).
 */
const PATHS = {
  regimeGeral: '/calculadora/regime-geral',
  xmlValidate: '/calculadora/xml/validate',
  versao: '/calculadora/dados-abertos/versao',
  situacoes: '/situacoes-tributarias/cbs-ibs',
  classificacoes: '/classificacoes-tributarias/cbs-ibs',
  fundamentacoes: '/fundamentacoes-legais',
} as const;

/** Docs oficiais: POST /api/calculadora/simples-nacional no sidecar rtc-simples. */
const SIMPLES_PATHS = {
  calcular: [
    '/api/calculadora/simples-nacional',
    '/calculadora/simples-nacional',
  ],
  versao: [
    '/api/calculadora/dados-abertos/versao',
    '/calculadora/dados-abertos/versao',
    '/dados-abertos/versao',
  ],
} as const;

export class HttpFiscalEngineAdapter implements FiscalEnginePort {
  constructor(
    private readonly regularBaseUrl: string,
    private readonly timeoutMs: number,
    private readonly simplesBaseUrl: string = process.env.RTC_SIMPLES_BASE_URL ??
      'http://127.0.0.1:8082',
  ) {}

  async validateXml(xmlContent: string): Promise<XsdValidationResult> {
    const started = Date.now();
    const payload = await this.requestJson<{
      valid?: boolean;
      valido?: boolean;
      errors?: Array<{ code?: string; message?: string }>;
      erros?: Array<{ codigo?: string; mensagem?: string }>;
    }>('POST', PATHS.xmlValidate, { xml: xmlContent });

    const errors = (payload.errors ?? payload.erros ?? []).map((e) => {
      const row = e as {
        code?: string;
        message?: string;
        codigo?: string;
        mensagem?: string;
      };
      return {
        code: row.code ?? row.codigo ?? 'XSD_ERROR',
        message: row.message ?? row.mensagem ?? 'Erro XSD',
      };
    });

    return {
      valid: Boolean(payload.valid ?? payload.valido ?? errors.length === 0),
      errors,
      latencyMs: Date.now() - started,
    };
  }

  async calculateRegimeGeral(
    items: RegimeGeralItemInput[],
    options?: RegimeGeralOptions,
  ): Promise<RegimeGeralResult> {
    const started = Date.now();
    const payload = await this.requestJson<{
      items?: Array<{
        calcCbsBrl?: string | number;
        calcIbsBrl?: string | number;
        calcCbsRate?: string | number;
        calcIbsRate?: string | number;
        cbs?: string | number;
        ibs?: string | number;
        aliquotaCbs?: string | number;
        aliquotaIbs?: string | number;
      }>;
      itens?: Array<Record<string, string | number>>;
    }>('POST', PATHS.regimeGeral, {
      items,
      ...(options?.referenceYear != null
        ? { referenceYear: options.referenceYear, ano: options.referenceYear }
        : {}),
    });

    const rawItems = payload.items ?? payload.itens ?? [];
    return {
      items: rawItems.map((item) => ({
        calcCbsBrl: toMoney(
          item.calcCbsBrl ?? item.cbs ?? '0',
        ),
        calcIbsBrl: toMoney(
          item.calcIbsBrl ?? item.ibs ?? '0',
        ),
        calcCbsRate: String(
          item.calcCbsRate ?? item.aliquotaCbs ?? '0',
        ),
        calcIbsRate: String(
          item.calcIbsRate ?? item.aliquotaIbs ?? '0',
        ),
      })),
      latencyMs: Date.now() - started,
    };
  }

  async calculateSimplesNacional(
    input: SimplesNacionalInput,
  ): Promise<SimplesNacionalResult> {
    const started = Date.now();
    const payload = await this.requestJsonWithFallback<{
      dasBrl?: string | number;
      das?: string | number;
      valorDas?: string | number;
      cbsSnBrl?: string | number;
      ibsSnBrl?: string | number;
      creditoB2bBrl?: string | number;
      custoB2bBrl?: string | number;
      resultadoBrl?: string | number;
      resultado?: string | number;
      aliquotaEfetivaDas?: string | number;
      pCbsSn?: string | number;
      pIbsSn?: string | number;
      versaoApp?: string;
      engineVersion?: string;
    }>(this.simplesBaseUrl, 'POST', SIMPLES_PATHS.calcular, input);

    const version =
      payload.engineVersion ??
      payload.versaoApp ??
      (await this.getSimplesVersion()).versaoApp;

    return {
      dasBrl: toMoney(payload.dasBrl ?? payload.das ?? payload.valorDas ?? '0'),
      cbsSnBrl: toMoney(payload.cbsSnBrl ?? '0'),
      ibsSnBrl: toMoney(payload.ibsSnBrl ?? '0'),
      creditoB2bBrl: toMoney(payload.creditoB2bBrl ?? '0'),
      custoB2bBrl: toMoney(payload.custoB2bBrl ?? '0'),
      resultadoBrl: toMoney(payload.resultadoBrl ?? payload.resultado ?? '0'),
      aliquotaEfetivaDas: String(
        payload.aliquotaEfetivaDas ?? input.aliquotaEfetivaDas,
      ),
      pCbsSn: String(payload.pCbsSn ?? input.pCbsSn),
      pIbsSn: String(payload.pIbsSn ?? input.pIbsSn),
      engineVersion: version,
      latencyMs: Date.now() - started,
    };
  }

  async getVersion(): Promise<RtcVersionInfo> {
    const version = await this.requestJson<{
      versaoApp?: string;
      versaoDb?: string;
      dataVersaoDb?: string;
    }>('GET', PATHS.versao);

    const tables = await this.fetchCatalogTables();
    const consolidated = JSON.stringify({
      versaoApp: version.versaoApp ?? '',
      versaoDb: version.versaoDb ?? '',
      dataVersaoDb: version.dataVersaoDb ?? '',
      ncm: tables.ncm,
      cst: tables.cst,
      cclasstrib: tables.cclasstrib,
      legalBasis: tables.legalBasis,
    });

    return {
      versaoApp: version.versaoApp ?? 'unknown',
      versaoDb: version.versaoDb ?? 'unknown',
      dataVersaoDb: (version.dataVersaoDb ?? '1970-01-01').slice(0, 10),
      checksumSha256: createHash('sha256').update(consolidated).digest('hex'),
    };
  }

  async getSimplesVersion(): Promise<RtcVersionInfo> {
    try {
      const version = await this.requestJsonWithFallback<{
        versaoApp?: string;
        versaoDb?: string;
        dataVersaoDb?: string;
      }>(this.simplesBaseUrl, 'GET', SIMPLES_PATHS.versao);
      const consolidated = JSON.stringify({
        versaoApp: version.versaoApp ?? '',
        versaoDb: version.versaoDb ?? '',
        dataVersaoDb: version.dataVersaoDb ?? '',
      });
      return {
        versaoApp: version.versaoApp ?? 'unknown',
        versaoDb: version.versaoDb ?? 'unknown',
        dataVersaoDb: (version.dataVersaoDb ?? '1970-01-01').slice(0, 10),
        checksumSha256: createHash('sha256').update(consolidated).digest('hex'),
      };
    } catch {
      return {
        versaoApp: 'unknown',
        versaoDb: 'unknown',
        dataVersaoDb: '1970-01-01',
        checksumSha256: '0'.repeat(64),
      };
    }
  }

  async fetchCatalogTables(): Promise<CatalogTablesPayload> {
    const [situacoes, classificacoes, fundamentacoes] = await Promise.all([
      this.requestJson<unknown>('GET', PATHS.situacoes),
      this.requestJson<unknown>('GET', PATHS.classificacoes),
      this.requestJson<unknown>('GET', PATHS.fundamentacoes),
    ]);

    const cst = mapCatalogRows(situacoes, 'CST');
    const cclasstrib = mapCatalogRows(classificacoes, 'CCLASSTRIB');
    const legalBasis = mapCatalogRows(fundamentacoes, 'LEGAL_BASIS');
    // NCM pode vir embutido nas classificações; extrai códigos únicos.
    const ncmMap = new Map<string, CatalogRow>();
    for (const row of cclasstrib) {
      const ncm = typeof row.metadataJson?.ncm === 'string'
        ? row.metadataJson.ncm
        : row.parentCode;
      if (ncm && /^\d{8}$/.test(ncm) && !ncmMap.has(ncm)) {
        ncmMap.set(ncm, {
          code: ncm,
          description: `NCM ${ncm}`,
          effectiveFrom: row.effectiveFrom,
          legalBasisRef: row.legalBasisRef,
        });
      }
    }

    return {
      ncm: [...ncmMap.values()],
      cst,
      cclasstrib,
      legalBasis,
    };
  }

  private async requestJsonWithFallback<T>(
    baseUrl: string,
    method: 'GET' | 'POST',
    paths: readonly string[],
    body?: unknown,
  ): Promise<T> {
    let lastError: unknown;
    for (const path of paths) {
      try {
        return await this.requestJson<T>(method, path, body, baseUrl);
      } catch (error) {
        lastError = error;
        const status =
          error instanceof ApiException &&
          error.details &&
          typeof error.details === 'object' &&
          'status' in error.details
            ? Number((error.details as { status?: number }).status)
            : undefined;
        if (status !== 404) {
          throw error;
        }
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new ApiException(
          ErrorCodes.RTC_ENGINE_UNAVAILABLE,
          'Sidecar RTC Simples indisponível',
          HttpStatus.BAD_GATEWAY,
        );
  }

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    baseUrl: string = this.regularBaseUrl,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new ApiException(
          ErrorCodes.RTC_ENGINE_UNAVAILABLE,
          `Sidecar RTC respondeu ${response.status}`,
          HttpStatus.BAD_GATEWAY,
          { path, status: response.status },
        );
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof ApiException) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ApiException(
          ErrorCodes.RTC_ENGINE_TIMEOUT,
          'Timeout na chamada ao sidecar RTC',
          HttpStatus.GATEWAY_TIMEOUT,
          { path },
        );
      }
      throw new ApiException(
        ErrorCodes.RTC_ENGINE_UNAVAILABLE,
        'Sidecar RTC indisponível',
        HttpStatus.BAD_GATEWAY,
        { path, cause: error instanceof Error ? error.message : String(error) },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function toMoney(value: string | number): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '0.00';
  return n.toFixed(2);
}

function mapCatalogRows(payload: unknown, kind: string): CatalogRow[] {
  const list = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data)
      : payload &&
          typeof payload === 'object' &&
          Array.isArray((payload as { items?: unknown }).items)
        ? ((payload as { items: unknown[] }).items)
        : [];

  return list
    .filter((row): row is Record<string, unknown> =>
      Boolean(row) && typeof row === 'object',
    )
    .map((row) => {
      const code = String(
        row.codigo ?? row.code ?? row.cClassTrib ?? row.cst ?? '',
      );
      return {
        code,
        parentCode:
          row.parentCode != null
            ? String(row.parentCode)
            : row.cst != null
              ? String(row.cst)
              : null,
        description: String(
          row.descricao ?? row.description ?? `${kind} ${code}`,
        ),
        legalBasisRef:
          row.legalBasisRef != null
            ? String(row.legalBasisRef)
            : row.fundamentacao != null
              ? String(row.fundamentacao)
              : null,
        legalBasisText:
          row.legalBasisText != null ? String(row.legalBasisText) : null,
        effectiveFrom: String(
          row.effectiveFrom ?? row.inicioVigencia ?? '2026-01-01',
        ).slice(0, 10),
        effectiveTo:
          row.effectiveTo != null
            ? String(row.effectiveTo).slice(0, 10)
            : row.fimVigencia != null
              ? String(row.fimVigencia).slice(0, 10)
              : null,
        metadataJson: row as Record<string, unknown>,
      };
    })
    .filter((row) => row.code.length > 0);
}
