import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';

import type {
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
import {
  CBS_RATE_2026,
  CBS_RATE_2027,
  IBS_RATE_2026,
  IBS_RATE_2027,
} from '../fiscal-engine.types';

/**
 * Adaptador mock determinístico — 7 cenários oficiais do Analista Fiscal.
 * Ativado apenas com RTC_ENGINE_MODE=mock (bloqueado em production).
 *
 * Detecção de cenário (prioridade):
 * 1. XML contendo `<!--scenario:N-->` ou accessKey/item markers
 * 2. Heurísticas sobre items (CST, NCM, hasIbscbsGroup, valores)
 */
export class MockFiscalEngineAdapter implements FiscalEnginePort {
  private readonly catalog: CatalogTablesPayload;

  constructor() {
    this.catalog = buildOfficialMockCatalog();
  }

  async validateXml(xmlContent: string): Promise<XsdValidationResult> {
    const started = Date.now();
    const scenario = detectScenarioFromXml(xmlContent);
    if (scenario === 6) {
      return {
        valid: false,
        errors: [
          {
            code: 'XSD_ERROR',
            message: 'Estrutura XML inválida / schema NF-e rejeitado',
          },
        ],
        latencyMs: Date.now() - started,
      };
    }
    return { valid: true, errors: [], latencyMs: Date.now() - started };
  }

  async calculateRegimeGeral(
    items: RegimeGeralItemInput[],
    options?: RegimeGeralOptions,
  ): Promise<RegimeGeralResult> {
    const started = Date.now();
    const year = options?.referenceYear ?? 2026;
    const cbsRate = year >= 2027 ? CBS_RATE_2027 : CBS_RATE_2026;
    const ibsRate = year >= 2027 ? IBS_RATE_2027 : IBS_RATE_2026;
    const resultItems = items.map((item) => {
      const base = new Decimal(item.baseCalculoBrl || '0');
      // Cenário 5: NCM sem mapeamento → sem cálculo de alíquota (0)
      if (item.ncm === '00000000' || item.ncm === '99999999') {
        return {
          calcCbsBrl: '0.00',
          calcIbsBrl: '0.00',
          calcCbsRate: '0',
          calcIbsRate: '0',
        };
      }
      const calcCbs = base.mul(cbsRate).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
      const calcIbs = base.mul(ibsRate).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
      return {
        calcCbsBrl: calcCbs.toFixed(2),
        calcIbsBrl: calcIbs.toFixed(2),
        calcCbsRate: cbsRate.toFixed(4),
        calcIbsRate: ibsRate.toFixed(4),
      };
    });
    return { items: resultItems, latencyMs: Date.now() - started };
  }

  async calculateSimplesNacional(
    input: SimplesNacionalInput,
  ): Promise<SimplesNacionalResult> {
    const started = Date.now();
    const fat = new Decimal(input.faturamentoBrl || '0');
    const compras = new Decimal(input.comprasComCreditoBrl || '0');
    const outros = new Decimal(input.outrosCustosBrl || '0');
    const dasRate = percentToFraction(input.aliquotaEfetivaDas);
    const pCbs = percentToFraction(input.pCbsSn);
    const pIbs = percentToFraction(input.pIbsSn);
    const b2bShare = percentToFraction(input.percentualClientesB2b);

    const dasBrl = fat.mul(dasRate);
    const cbsSnBrl = fat.mul(pCbs);
    const ibsSnBrl = fat.mul(pIbs);
    const creditoB2b = fat.mul(b2bShare).mul(pCbs.plus(pIbs));
    const fatB2b = fat.mul(b2bShare);
    const custoB2b = fatB2b.minus(creditoB2b);
    const resultado = fat.minus(dasBrl).minus(compras).minus(outros);

    return {
      dasBrl: money(dasBrl),
      cbsSnBrl: money(cbsSnBrl),
      ibsSnBrl: money(ibsSnBrl),
      creditoB2bBrl: money(creditoB2b),
      custoB2bBrl: money(custoB2b),
      resultadoBrl: money(resultado),
      aliquotaEfetivaDas: dasRate.toFixed(6),
      pCbsSn: pCbs.toFixed(6),
      pIbsSn: pIbs.toFixed(6),
      engineVersion: 'mock-simples-1.0.0',
      latencyMs: Date.now() - started,
    };
  }

  async getVersion(): Promise<RtcVersionInfo> {
    const tables = await this.fetchCatalogTables();
    const payload = JSON.stringify({
      versaoApp: 'mock-1.0.0',
      versaoDb: 'mock-db-2026.01',
      dataVersaoDb: '2026-01-01',
      ncm: tables.ncm,
      cst: tables.cst,
      cclasstrib: tables.cclasstrib,
      legalBasis: tables.legalBasis,
    });
    return {
      versaoApp: 'mock-1.0.0',
      versaoDb: 'mock-db-2026.01',
      dataVersaoDb: '2026-01-01',
      checksumSha256: createHash('sha256').update(payload).digest('hex'),
    };
  }

  async getSimplesVersion(): Promise<RtcVersionInfo> {
    const payload = JSON.stringify({
      versaoApp: 'mock-simples-1.0.0',
      versaoDb: 'mock-simples-db-2027.01',
      dataVersaoDb: '2027-01-01',
    });
    return {
      versaoApp: 'mock-simples-1.0.0',
      versaoDb: 'mock-simples-db-2027.01',
      dataVersaoDb: '2027-01-01',
      checksumSha256: createHash('sha256').update(payload).digest('hex'),
    };
  }

  async fetchCatalogTables(): Promise<CatalogTablesPayload> {
    return this.catalog;
  }
}

function buildOfficialMockCatalog(): CatalogTablesPayload {
  const from = '2026-01-01';
  return {
    ncm: [
      {
        code: '22030000',
        description: 'Cervejas de malte',
        effectiveFrom: from,
        legalBasisRef: 'LC 214/2025',
      },
      {
        code: '84713012',
        description: 'Notebooks',
        effectiveFrom: from,
        legalBasisRef: 'LC 214/2025',
      },
    ],
    cst: [
      {
        code: '000',
        description: 'Tributação integral',
        effectiveFrom: from,
        legalBasisRef: 'NT 2025.002-RTC',
      },
      {
        code: '010',
        description: 'Tributação com alíquotas uniformes',
        effectiveFrom: from,
        legalBasisRef: 'NT 2025.002-RTC',
      },
    ],
    cclasstrib: [
      {
        code: '000001',
        parentCode: '000',
        description: 'Situação tributária padrão IBS/CBS',
        effectiveFrom: from,
        legalBasisRef: 'LC 214/2025, Art. 343',
        legalBasisText: 'Tributação integral CBS/IBS no Regime Regular',
      },
      {
        code: '000002',
        parentCode: '000',
        description: 'Classificação alternativa',
        effectiveFrom: from,
        legalBasisRef: 'LC 214/2025',
      },
    ],
    legalBasis: [
      {
        code: 'LC214-343',
        description: 'Alíquotas CBS/IBS',
        legalBasisRef: 'LC 214/2025, Art. 343 e Art. 346',
        legalBasisText:
          'LC 214/2025, Art. 343 e Art. 346; NT 2025.002-RTC (UB35-10/UB67-10)',
        effectiveFrom: from,
      },
      {
        code: 'LC214-348',
        description: 'Grupo IBSCBS e Simples',
        legalBasisRef: 'LC 214/2025, Art. 348',
        legalBasisText: 'LC 214/2025, Art. 348, § 1º e III, "c"',
        effectiveFrom: from,
      },
    ],
  };
}

function money(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2);
}

/**
 * Premissas do Simples chegam em percentual (7.30, 2.20, 0.03, 100).
 * Valores > 1 ou iguais a 0.03 típicos de IBS SN são sempre /100.
 * Frações já normalizadas (<= 1 e com mais casas, ex. 0.073000) também são aceitas
 * quando o valor absoluto é <= 1 e a parte percentual inequívoca não se aplica
 * a alíquotas de DAS (>= 1). Para IBS 0.03%, 0.03 / 100 = 0.0003.
 */
export function percentToFraction(raw: string): Decimal {
  return new Decimal(raw || '0').div(100);
}

/** Aceita fração (0.073) ou percentual (7.30). Valores > 1 são percentuais. */
export function normalizeRate(raw: string): Decimal {
  const value = new Decimal(raw || '0');
  return value.abs().gt(1) ? value.div(100) : value;
}

export function detectScenarioFromXml(xml: string): number | null {
  const marker = xml.match(/<!--\s*scenario:(\d)\s*-->/i);
  if (marker?.[1]) {
    return Number(marker[1]);
  }
  if (xml.includes('SCENARIO_6_XSD') || xml.includes('invalid-root-tag')) {
    return 6;
  }
  return null;
}
