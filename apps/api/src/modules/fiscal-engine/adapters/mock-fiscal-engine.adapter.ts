import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';

import type {
  CatalogTablesPayload,
  FiscalEnginePort,
  RegimeGeralItemInput,
  RegimeGeralResult,
  RtcVersionInfo,
  XsdValidationResult,
} from '../fiscal-engine.types';
import {
  CBS_RATE_2026,
  IBS_RATE_2026,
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
  ): Promise<RegimeGeralResult> {
    const started = Date.now();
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
      const calcCbs = base.mul(CBS_RATE_2026).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
      const calcIbs = base.mul(IBS_RATE_2026).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
      return {
        calcCbsBrl: calcCbs.toFixed(2),
        calcIbsBrl: calcIbs.toFixed(2),
        calcCbsRate: CBS_RATE_2026.toFixed(4),
        calcIbsRate: IBS_RATE_2026.toFixed(4),
      };
    });
    return { items: resultItems, latencyMs: Date.now() - started };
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
