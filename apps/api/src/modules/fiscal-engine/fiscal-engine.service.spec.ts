import { describe, expect, it, beforeEach } from 'vitest';

import { MockFiscalEngineAdapter } from './adapters/mock-fiscal-engine.adapter';
import {
  assertMockAllowedInEnv,
  FiscalEngineService,
} from './fiscal-engine.service';
import type {
  AuditInvoiceInput,
  CatalogTablesPayload,
  FiscalEnginePort,
  RegimeGeralItemInput,
  RegimeGeralResult,
  RtcVersionInfo,
  SimplesNacionalInput,
  SimplesNacionalResult,
  XsdValidationResult,
} from './fiscal-engine.types';
import { ApiException } from '../../common/errors/api.exception';
import { ErrorCodes } from '@saas-fiscal/shared';

function baseItem(
  overrides: Partial<AuditInvoiceInput['items'][number]> = {},
): AuditInvoiceInput['items'][number] {
  return {
    itemNumber: 1,
    ncm: '22030000',
    cfop: '5102',
    xProd: 'Cerveja',
    totalValueBrl: '1000.00',
    declaredCst: '000',
    declaredCclasstrib: '000001',
    declaredCbsBrl: '9.00',
    declaredIbsBrl: '1.00',
    hasIbscbsGroup: true,
    ...overrides,
  };
}

function input(
  overrides: Partial<AuditInvoiceInput> & {
    scenario?: number;
  } = {},
): AuditInvoiceInput {
  const { scenario, ...rest } = overrides;
  const marker = scenario ? `<!--scenario:${scenario}-->` : '';
  return {
    accessKey44: '35260112345678000195550010000000011000000001',
    xmlContent: `${marker}<nfeSimulado><accessKey44>35260112345678000195550010000000011000000001</accessKey44></nfeSimulado>`,
    competence: '2026-01',
    taxRegime: 'LUCRO_PRESUMIDO',
    crt: 3,
    items: [baseItem()],
    ...rest,
  };
}

describe('FiscalEngineService — 7 cenários oficiais', () => {
  let service: FiscalEngineService;

  beforeEach(() => {
    service = new FiscalEngineService();
    service.setAdapterForTests(new MockFiscalEngineAdapter(), 'mock');
  });

  it('1) Regime Regular conforme 2026 → GREEN (0 findings, risk 0)', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 1,
        items: [
          baseItem({
            declaredCbsBrl: '9.00',
            declaredIbsBrl: '1.00',
            declaredCst: '000',
            declaredCclasstrib: '000001',
          }),
        ],
      }),
    );
    expect(result.xsdValid).toBe(true);
    expect(result.findings).toHaveLength(0);
    expect(result.calcCbsBrl).toBe('9.00');
    expect(result.calcIbsBrl).toBe('1.00');
  });

  it('2) Divergência IBS/CBS → RED/HIGH com riskBrl = |diff|', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 2,
        items: [
          baseItem({
            declaredCbsBrl: '0.00',
            declaredIbsBrl: '0.00',
          }),
        ],
      }),
    );
    expect(result.findings.some((f) => f.code === 'CBS_RATE_DIVERGENCE')).toBe(
      true,
    );
    expect(result.findings.some((f) => f.code === 'IBS_RATE_DIVERGENCE')).toBe(
      true,
    );
    const cbs = result.findings.find((f) => f.code === 'CBS_RATE_DIVERGENCE');
    expect(cbs?.severity).toBe('HIGH');
    expect(cbs?.riskBrl).toBe('9.00');
    expect(cbs?.legalBasisRef).toContain('LC 214/2025');
  });

  it('3) CST inválido → INVALID_CST HIGH', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 3,
        items: [baseItem({ declaredCst: '999', declaredCclasstrib: '000001' })],
      }),
    );
    expect(result.findings.some((f) => f.code === 'INVALID_CST')).toBe(true);
    expect(
      result.findings.find((f) => f.code === 'INVALID_CST')?.severity,
    ).toBe('HIGH');
  });

  it('4) Grupo IBSCBS ausente no Regime Regular → CRITICAL', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 4,
        items: [baseItem({ hasIbscbsGroup: false })],
      }),
    );
    const finding = result.findings.find(
      (f) => f.code === 'MISSING_IBSCBS_GROUP',
    );
    expect(finding).toBeTruthy();
    expect(finding?.severity).toBe('CRITICAL');
    expect(finding?.riskBrl).toBe('10.00');
    expect(finding?.legalBasisRef).toContain('Art. 348');
  });

  it('5) NCM sem mapeamento → AMBER/MEDIUM MANUAL_REVIEW risk 0', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 5,
        items: [baseItem({ ncm: '99999999' })],
      }),
    );
    const finding = result.findings.find((f) => f.code === 'UNMAPPED_NCM');
    expect(finding?.severity).toBe('MEDIUM');
    expect(finding?.status).toBe('MANUAL_REVIEW');
    expect(finding?.riskBrl).toBe('0.00');
  });

  it('6) Rejeição estrutural XSD → CRITICAL risk 0', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 6,
        xmlContent:
          '<!--scenario:6--><invalid-root-tag>SCENARIO_6_XSD</invalid-root-tag>',
      }),
    );
    expect(result.xsdValid).toBe(false);
    expect(result.findings[0]?.code).toBe('XSD_ERROR');
    expect(result.findings[0]?.severity).toBe('CRITICAL');
    expect(result.findings[0]?.riskBrl).toBe('0.00');
  });

  it('7) Simples/MEI 2026 sem IBSCBS → GREEN 0 findings', async () => {
    const result = await service.auditInvoice(
      input({
        scenario: 7,
        taxRegime: 'SIMPLES_NACIONAL',
        items: [baseItem({ hasIbscbsGroup: false })],
      }),
    );
    expect(result.xsdValid).toBe(true);
    expect(result.findings).toHaveLength(0);
  });

  it('comentário <!--scenario:7--> não bypassa auditoria de Regime Regular', async () => {
    const result = await service.auditInvoice(
      input({
        taxRegime: 'LUCRO_REAL',
        crt: 3,
        xmlContent:
          '<!--scenario:7--><nfeSimulado><accessKey44>35260112345678000195550010000000011000000001</accessKey44></nfeSimulado>',
        items: [baseItem({ hasIbscbsGroup: false })],
      }),
    );
    expect(
      result.findings.some((f) => f.code === 'MISSING_IBSCBS_GROUP'),
    ).toBe(true);
  });

  it('CST 200 com cClassTrib 000001 emite CST_CCLASSTRIB_MISMATCH', async () => {
    const result = await service.auditInvoice(
      input({
        items: [
          baseItem({
            declaredCst: '200',
            declaredCclasstrib: '000001',
          }),
        ],
      }),
    );
    const finding = result.findings.find(
      (f) => f.code === 'CST_CCLASSTRIB_MISMATCH',
    );
    expect(finding).toBeTruthy();
    expect(finding?.severity).toBe('HIGH');
  });

  it('impede mock quando NODE_ENV=production', () => {
    expect(() => assertMockAllowedInEnv('mock', 'production')).toThrow(
      ApiException,
    );
    try {
      assertMockAllowedInEnv('mock', 'production');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe(
        ErrorCodes.RTC_MOCK_FORBIDDEN_IN_PRODUCTION,
      );
    }
    expect(() => assertMockAllowedInEnv('mock', 'test')).not.toThrow();
    expect(() => assertMockAllowedInEnv('http', 'production')).not.toThrow();
  });
});

class HttpStubAdapter implements FiscalEnginePort {
  async validateXml(): Promise<XsdValidationResult> {
    return { valid: true, errors: [], latencyMs: 1 };
  }

  async calculateRegimeGeral(
    items: RegimeGeralItemInput[],
  ): Promise<RegimeGeralResult> {
    return {
      items: items.map(() => ({
        calcCbsBrl: '9.00',
        calcIbsBrl: '1.00',
        calcCbsRate: '0.9',
        calcIbsRate: '0.1',
      })),
      latencyMs: 1,
    };
  }

  async calculateSimplesNacional(
    _input: SimplesNacionalInput,
  ): Promise<SimplesNacionalResult> {
    return {
      dasBrl: '0.00',
      cbsSnBrl: '0.00',
      ibsSnBrl: '0.00',
      creditoB2bBrl: '0.00',
      custoB2bBrl: '0.00',
      resultadoBrl: '0.00',
      aliquotaEfetivaDas: '0',
      pCbsSn: '0',
      pIbsSn: '0',
      engineVersion: 'stub',
      latencyMs: 1,
    };
  }

  async getVersion(): Promise<RtcVersionInfo> {
    return {
      versaoApp: 'stub',
      versaoDb: 'stub',
      dataVersaoDb: '2026-01-01',
      checksumSha256: '0'.repeat(64),
    };
  }

  async getSimplesVersion(): Promise<RtcVersionInfo> {
    return {
      versaoApp: 'stub-simples',
      versaoDb: 'stub',
      dataVersaoDb: '2026-01-01',
      checksumSha256: '0'.repeat(64),
    };
  }

  async fetchCatalogTables(): Promise<CatalogTablesPayload> {
    return { ncm: [], cst: [], cclasstrib: [], legalBasis: [] };
  }
}

describe('FiscalEngineService — modo http', () => {
  it('XML LUCRO_REAL sem IBSCBS com <!--scenario:7--> gera MISSING_IBSCBS_GROUP e não GREEN', async () => {
    const service = new FiscalEngineService();
    service.setAdapterForTests(new HttpStubAdapter(), 'http');
    expect(service.getMode()).toBe('http');

    const result = await service.auditInvoice(
      input({
        taxRegime: 'LUCRO_REAL',
        crt: 3,
        xmlContent:
          '<!--scenario:7--><nfeProc><NFe><infNFe Id="NFe35260112345678000195550010000000011000000001"></infNFe></NFe></nfeProc>',
        items: [baseItem({ hasIbscbsGroup: false })],
      }),
    );

    const finding = result.findings.find(
      (f) => f.code === 'MISSING_IBSCBS_GROUP',
    );
    expect(finding).toBeTruthy();
    expect(finding?.severity).toBe('CRITICAL');
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings.some((f) => f.code === 'MISSING_IBSCBS_GROUP')).toBe(
      true,
    );
  });
});
