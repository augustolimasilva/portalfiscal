import { Decimal } from 'decimal.js';

export type TaxRegimeKind =
  | 'SIMPLES_NACIONAL'
  | 'LUCRO_PRESUMIDO'
  | 'LUCRO_REAL'
  | 'MEI';

export type FindingCode =
  | 'CBS_RATE_DIVERGENCE'
  | 'IBS_RATE_DIVERGENCE'
  | 'INVALID_CST'
  | 'CST_CCLASSTRIB_MISMATCH'
  | 'MISSING_IBSCBS_GROUP'
  | 'UNMAPPED_NCM'
  | 'XSD_ERROR';

export type FindingSeverity =
  | 'CRITICAL'
  | 'HIGH'
  | 'MEDIUM'
  | 'LOW'
  | 'INFO';

export type FindingStatus =
  | 'OPEN'
  | 'IN_REVIEW'
  | 'RESOLVED'
  | 'IGNORED'
  | 'MANUAL_REVIEW';

export type DeclaredItemTaxes = {
  itemNumber: number;
  ncm: string;
  cfop: string;
  xProd: string;
  totalValueBrl: string;
  declaredCst?: string | null;
  declaredCclasstrib?: string | null;
  declaredCbsBrl: string;
  declaredIbsBrl: string;
  hasIbscbsGroup: boolean;
};

export type AuditInvoiceInput = {
  accessKey44: string;
  xmlContent: string;
  competence: string;
  taxRegime: TaxRegimeKind;
  /** CRT 1=Simples, 2=Simples excesso, 3=Regime Normal, 4=MEI */
  crt?: number;
  items: DeclaredItemTaxes[];
};

export type EngineFinding = {
  code: FindingCode;
  severity: FindingSeverity;
  status: FindingStatus;
  riskBrl: string;
  title: string;
  legalBasisRef: string;
  legalBasisText: string;
  itemNumber?: number;
  detailsJson: Record<string, unknown>;
};

export type ItemRecalcResult = {
  itemNumber: number;
  calcCbsBrl: string;
  calcIbsBrl: string;
  calcCbsRate: string;
  calcIbsRate: string;
};

export type AuditInvoiceResult = {
  xsdValid: boolean;
  calcCbsBrl: string;
  calcIbsBrl: string;
  rtcLatencyMs: number;
  items: ItemRecalcResult[];
  findings: EngineFinding[];
};

export type RtcVersionInfo = {
  versaoApp: string;
  versaoDb: string;
  dataVersaoDb: string; // ISO date YYYY-MM-DD
  /** Checksum calculado no backend sobre payload consolidado das tabelas. */
  checksumSha256: string;
};

export type CatalogRow = {
  code: string;
  parentCode?: string | null;
  description: string;
  legalBasisRef?: string | null;
  legalBasisText?: string | null;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo?: string | null;
  metadataJson?: Record<string, unknown>;
};

export type CatalogTablesPayload = {
  ncm: CatalogRow[];
  cst: CatalogRow[];
  cclasstrib: CatalogRow[];
  legalBasis: CatalogRow[];
};

export type XsdValidationResult = {
  valid: boolean;
  errors: Array<{ code: string; message: string }>;
  latencyMs: number;
};

export type RegimeGeralItemInput = {
  ncm: string;
  cfop: string;
  cst?: string | null;
  cClassTrib?: string | null;
  baseCalculoBrl: string;
  hasIbscbsGroup: boolean;
};

export type RegimeGeralResult = {
  items: Array<{
    calcCbsBrl: string;
    calcIbsBrl: string;
    calcCbsRate: string;
    calcIbsRate: string;
  }>;
  latencyMs: number;
};

export type RegimeGeralOptions = {
  /** 2026 usa alíquotas de teste (0,9% + 0,1%); 2027 usa 10,4% + 0,1%. */
  referenceYear?: number;
};

export type SimplesNacionalInput = {
  faturamentoBrl: string;
  comprasComCreditoBrl: string;
  outrosCustosBrl: string;
  aliquotaEfetivaDas: string;
  pCbsSn: string;
  pIbsSn: string;
  percentualClientesB2b: string;
  referenceYear: number;
};

export type SimplesNacionalResult = {
  dasBrl: string;
  cbsSnBrl: string;
  ibsSnBrl: string;
  creditoB2bBrl: string;
  custoB2bBrl: string;
  resultadoBrl: string;
  aliquotaEfetivaDas: string;
  pCbsSn: string;
  pIbsSn: string;
  engineVersion: string;
  latencyMs: number;
};

export interface FiscalEnginePort {
  validateXml(xmlContent: string): Promise<XsdValidationResult>;
  calculateRegimeGeral(
    items: RegimeGeralItemInput[],
    options?: RegimeGeralOptions,
  ): Promise<RegimeGeralResult>;
  calculateSimplesNacional(
    input: SimplesNacionalInput,
  ): Promise<SimplesNacionalResult>;
  getVersion(): Promise<RtcVersionInfo>;
  getSimplesVersion(): Promise<RtcVersionInfo>;
  fetchCatalogTables(): Promise<CatalogTablesPayload>;
}

export const TOLERANCE_BRL = new Decimal('0.01');
export const CBS_RATE_2026 = new Decimal('0.009'); // 0,9%
export const IBS_RATE_2026 = new Decimal('0.001'); // 0,1%
export const CBS_RATE_2027 = new Decimal('0.104'); // 10,4%
export const IBS_RATE_2027 = new Decimal('0.001'); // 0,1%

export const LEGAL = {
  RATE_DIVERGENCE:
    'LC 214/2025, Art. 343 e Art. 346; NT 2025.002-RTC (UB35-10/UB67-10)',
  INVALID_CST: 'NT 2025.002-RTC Rej. 1020 / UB13-10',
  CST_MISMATCH: 'NT 2025.002-RTC Rej. 1024 / UB14-20',
  MISSING_IBSCBS: 'LC 214/2025, Art. 348, § 1º',
  UNMAPPED_NCM: 'LC 214/2025; tabelas oficiais NCM/cClassTrib',
  XSD_ERROR: 'Schema XSD NF-e / grupos IBS/CBS (NT 2025.002-RTC)',
  SIMPLES_EXEMPT: 'LC 214/2025, Art. 348, III, "c"',
} as const;
