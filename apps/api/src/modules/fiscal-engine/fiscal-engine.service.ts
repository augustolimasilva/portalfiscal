import { HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import { Decimal } from 'decimal.js';

import { ApiException } from '../../common/errors/api.exception';
import { HttpFiscalEngineAdapter } from './adapters/http-fiscal-engine.adapter';
import { MockFiscalEngineAdapter } from './adapters/mock-fiscal-engine.adapter';
import type {
  AuditInvoiceInput,
  AuditInvoiceResult,
  CatalogTablesPayload,
  EngineFinding,
  FiscalEnginePort,
  RegimeGeralItemInput,
  RegimeGeralOptions,
  RegimeGeralResult,
  RtcVersionInfo,
  SimplesNacionalInput,
  SimplesNacionalResult,
  XsdValidationResult,
} from './fiscal-engine.types';
import {
  LEGAL,
  TOLERANCE_BRL,
} from './fiscal-engine.types';

@Injectable()
export class FiscalEngineService implements OnModuleInit {
  private adapter!: FiscalEnginePort;
  private mode: 'mock' | 'http' = 'http';

  onModuleInit(): void {
    this.mode = resolveEngineMode();
    if (this.mode === 'mock') {
      if (process.env.NODE_ENV === 'production') {
        throw new ApiException(
          ErrorCodes.RTC_MOCK_FORBIDDEN_IN_PRODUCTION,
          'RTC_ENGINE_MODE=mock é proibido quando NODE_ENV=production',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      this.adapter = new MockFiscalEngineAdapter();
      return;
    }

    const baseUrl =
      process.env.RTC_REGULAR_BASE_URL ?? 'http://127.0.0.1:8081';
    const simplesUrl =
      process.env.RTC_SIMPLES_BASE_URL ?? 'http://127.0.0.1:8082';
    const timeoutMs = Number(process.env.RTC_TIMEOUT_MS ?? 15_000);
    this.adapter = new HttpFiscalEngineAdapter(baseUrl, timeoutMs, simplesUrl);
  }

  /** Exposto para testes unitários. */
  setAdapterForTests(adapter: FiscalEnginePort, mode: 'mock' | 'http'): void {
    this.adapter = adapter;
    this.mode = mode;
  }

  getMode(): 'mock' | 'http' {
    return this.mode;
  }

  validateXml(xmlContent: string): Promise<XsdValidationResult> {
    return this.adapter.validateXml(xmlContent);
  }

  getVersion(): Promise<RtcVersionInfo> {
    return this.adapter.getVersion();
  }

  getSimplesVersion(): Promise<RtcVersionInfo> {
    return this.adapter.getSimplesVersion();
  }

  fetchCatalogTables(): Promise<CatalogTablesPayload> {
    return this.adapter.fetchCatalogTables();
  }

  calculateRegimeGeral(
    items: RegimeGeralItemInput[],
    options?: RegimeGeralOptions,
  ): Promise<RegimeGeralResult> {
    return this.adapter.calculateRegimeGeral(items, options);
  }

  calculateSimplesNacional(
    input: SimplesNacionalInput,
  ): Promise<SimplesNacionalResult> {
    return this.adapter.calculateSimplesNacional(input);
  }

  /**
   * Auditoria determinística de uma NF: XSD + recálculo RTC + findings.
   * A LLM nunca entra neste caminho.
   */
  async auditInvoice(input: AuditInvoiceInput): Promise<AuditInvoiceResult> {
    const xsd = await this.adapter.validateXml(input.xmlContent);

    if (!xsd.valid) {
      return {
        xsdValid: false,
        calcCbsBrl: '0.00',
        calcIbsBrl: '0.00',
        rtcLatencyMs: xsd.latencyMs,
        items: [],
        findings: [
          {
            code: 'XSD_ERROR',
            severity: 'CRITICAL',
            status: 'OPEN',
            riskBrl: '0.00',
            title: 'Rejeição estrutural XSD',
            legalBasisRef: LEGAL.XSD_ERROR,
            legalBasisText: LEGAL.XSD_ERROR,
            detailsJson: {
              accessKey44: input.accessKey44,
              errors: xsd.errors,
              rejectionCode: 'XSD_ERROR',
            },
          },
        ],
      };
    }

    // Cenário 7: Simples Nacional / MEI 2026 sem IBSCBS → GREEN, 0 findings
    const isSimplesOrMei =
      input.taxRegime === 'SIMPLES_NACIONAL' || input.taxRegime === 'MEI';
    const anyIbscbs = input.items.some((i) => i.hasIbscbsGroup);
    if (isSimplesOrMei && !anyIbscbs) {
      return {
        xsdValid: true,
        calcCbsBrl: '0.00',
        calcIbsBrl: '0.00',
        rtcLatencyMs: xsd.latencyMs,
        items: input.items.map((item) => ({
          itemNumber: item.itemNumber,
          calcCbsBrl: '0.00',
          calcIbsBrl: '0.00',
          calcCbsRate: '0',
          calcIbsRate: '0',
        })),
        findings: [],
      };
    }

    const recalc = await this.adapter.calculateRegimeGeral(
      input.items.map((item) => ({
        ncm: item.ncm,
        cfop: item.cfop,
        cst: item.declaredCst,
        cClassTrib: item.declaredCclasstrib,
        baseCalculoBrl: item.totalValueBrl,
        hasIbscbsGroup: item.hasIbscbsGroup,
      })),
    );

    const findings: EngineFinding[] = [];
    const itemResults = input.items.map((item, index) => {
      const calc = recalc.items[index] ?? {
        calcCbsBrl: '0.00',
        calcIbsBrl: '0.00',
        calcCbsRate: '0',
        calcIbsRate: '0',
      };

      const declaredCbs = new Decimal(item.declaredCbsBrl || '0');
      const declaredIbs = new Decimal(item.declaredIbsBrl || '0');
      const calcCbs = new Decimal(calc.calcCbsBrl);
      const calcIbs = new Decimal(calc.calcIbsBrl);
      const diffCbs = calcCbs.minus(declaredCbs).abs();
      const diffIbs = calcIbs.minus(declaredIbs).abs();

      const baseDetails = {
        accessKey44: input.accessKey44,
        itemNumber: item.itemNumber,
        declared: {
          cst: item.declaredCst ?? null,
          cClassTrib: item.declaredCclasstrib ?? null,
          cbsBrl: declaredCbs.toFixed(2),
          ibsBrl: declaredIbs.toFixed(2),
        },
        recalculated: {
          cbsBrl: calcCbs.toFixed(2),
          ibsBrl: calcIbs.toFixed(2),
          cbsRate: calc.calcCbsRate,
          ibsRate: calc.calcIbsRate,
        },
        diffCbsBrl: diffCbs.toFixed(2),
        diffIbsBrl: diffIbs.toFixed(2),
      };

      // Cenário 4: CRT 3 / Regime Regular sem grupo IBSCBS
      const isRegular =
        input.taxRegime === 'LUCRO_PRESUMIDO' ||
        input.taxRegime === 'LUCRO_REAL' ||
        input.crt === 3;
      if (isRegular && !item.hasIbscbsGroup) {
        const risk = calcCbs.plus(calcIbs);
        findings.push({
          code: 'MISSING_IBSCBS_GROUP',
          severity: 'CRITICAL',
          status: 'OPEN',
          riskBrl: risk.toFixed(2),
          title: 'Grupo IBSCBS ausente no Regime Regular',
          legalBasisRef: LEGAL.MISSING_IBSCBS,
          legalBasisText: LEGAL.MISSING_IBSCBS,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            riskBrl: risk.toFixed(2),
            rejectionCode: 'UB12-10',
          },
        });
        return {
          itemNumber: item.itemNumber,
          calcCbsBrl: calcCbs.toFixed(2),
          calcIbsBrl: calcIbs.toFixed(2),
          calcCbsRate: calc.calcCbsRate,
          calcIbsRate: calc.calcIbsRate,
        };
      }

      // Cenário 5: NCM sem mapeamento (heurística determinística; catálogo no sync)
      if (
        item.ncm === '00000000' ||
        item.ncm === '99999999' ||
        !/^\d{8}$/.test(item.ncm)
      ) {
        findings.push({
          code: 'UNMAPPED_NCM',
          severity: 'MEDIUM',
          status: 'MANUAL_REVIEW',
          riskBrl: '0.00',
          title: 'NCM sem mapeamento oficial IBS/CBS',
          legalBasisRef: LEGAL.UNMAPPED_NCM,
          legalBasisText: LEGAL.UNMAPPED_NCM,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            ncm: item.ncm,
            riskBrl: '0.00',
            rejectionCode: 'UNMAPPED_NCM',
          },
        });
        return {
          itemNumber: item.itemNumber,
          calcCbsBrl: '0.00',
          calcIbsBrl: '0.00',
          calcCbsRate: '0',
          calcIbsRate: '0',
        };
      }

      // Cenário 3: CST inválido / incompatível com cClassTrib
      const cst = item.declaredCst?.trim() ?? '';
      const cClass = item.declaredCclasstrib?.trim() ?? '';
      const cstInvalid =
        !/^\d{3}$/.test(cst) || cst === '999' || cst === 'XXX';
      if (cstInvalid) {
        findings.push({
          code: 'INVALID_CST',
          severity: 'HIGH',
          status: 'OPEN',
          riskBrl: calcCbs.plus(calcIbs).toFixed(2),
          title: 'CST IBS/CBS inválido',
          legalBasisRef: LEGAL.INVALID_CST,
          legalBasisText: LEGAL.INVALID_CST,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            riskBrl: calcCbs.plus(calcIbs).toFixed(2),
            rejectionCode: 'Rej. 1020 / UB13-10',
          },
        });
      } else if (cst && cClass && !cClass.startsWith(cst)) {
        findings.push({
          code: 'CST_CCLASSTRIB_MISMATCH',
          severity: 'HIGH',
          status: 'OPEN',
          riskBrl: calcCbs.plus(calcIbs).toFixed(2),
          title: 'CST incompatível com cClassTrib',
          legalBasisRef: LEGAL.CST_MISMATCH,
          legalBasisText: LEGAL.CST_MISMATCH,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            riskBrl: calcCbs.plus(calcIbs).toFixed(2),
            rejectionCode: 'Rej. 1024 / UB14-20',
          },
        });
      }

      // Cenário 2: divergência de alíquotas/valores > R$ 0,01
      if (diffCbs.gt(TOLERANCE_BRL)) {
        findings.push({
          code: 'CBS_RATE_DIVERGENCE',
          severity: 'HIGH',
          status: 'OPEN',
          riskBrl: diffCbs.toFixed(2),
          title: 'Divergência de CBS declarado vs. recalculado',
          legalBasisRef: LEGAL.RATE_DIVERGENCE,
          legalBasisText: LEGAL.RATE_DIVERGENCE,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            riskBrl: diffCbs.toFixed(2),
            rejectionCode: 'UB35-10',
          },
        });
      }
      if (diffIbs.gt(TOLERANCE_BRL)) {
        findings.push({
          code: 'IBS_RATE_DIVERGENCE',
          severity: 'HIGH',
          status: 'OPEN',
          riskBrl: diffIbs.toFixed(2),
          title: 'Divergência de IBS declarado vs. recalculado',
          legalBasisRef: LEGAL.RATE_DIVERGENCE,
          legalBasisText: LEGAL.RATE_DIVERGENCE,
          itemNumber: item.itemNumber,
          detailsJson: {
            ...baseDetails,
            riskBrl: diffIbs.toFixed(2),
            rejectionCode: 'UB67-10',
          },
        });
      }

      return {
        itemNumber: item.itemNumber,
        calcCbsBrl: calcCbs.toFixed(2),
        calcIbsBrl: calcIbs.toFixed(2),
        calcCbsRate: calc.calcCbsRate,
        calcIbsRate: calc.calcIbsRate,
      };
    });

    const totalCbs = itemResults.reduce(
      (acc, item) => acc.plus(item.calcCbsBrl),
      new Decimal(0),
    );
    const totalIbs = itemResults.reduce(
      (acc, item) => acc.plus(item.calcIbsBrl),
      new Decimal(0),
    );

    return {
      xsdValid: true,
      calcCbsBrl: totalCbs.toFixed(2),
      calcIbsBrl: totalIbs.toFixed(2),
      rtcLatencyMs: xsd.latencyMs + recalc.latencyMs,
      items: itemResults,
      findings,
    };
  }
}

export function resolveEngineMode(): 'mock' | 'http' {
  const raw = (process.env.RTC_ENGINE_MODE ?? 'http').toLowerCase().trim();
  return raw === 'mock' ? 'mock' : 'http';
}

/** Guard puro para testes: impede mock em production. */
export function assertMockAllowedInEnv(
  mode: string,
  nodeEnv: string | undefined,
): void {
  if (mode === 'mock' && nodeEnv === 'production') {
    throw new ApiException(
      ErrorCodes.RTC_MOCK_FORBIDDEN_IN_PRODUCTION,
      'RTC_ENGINE_MODE=mock é proibido quando NODE_ENV=production',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
