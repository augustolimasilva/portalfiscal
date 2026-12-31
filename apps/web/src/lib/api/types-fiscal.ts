import type { Semaphore } from '@saas-fiscal/shared';

export type PaginatedMeta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type FiscalDisclaimerMeta = {
  fiscalRuleVersionId: string;
  rtcRegularVersion: string;
  cclasstribDate: string;
  siscomexNcmDate: string;
  disclaimer: string;
  /** mock | http | sandbox | homolog — origem do motor RTC, quando disponível. */
  engineMode?: string;
};

export type ClientRecord = {
  id: string;
  tenantId: string;
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  establishmentType: 'MATRIZ' | 'FILIAL';
  taxRegime: 'SIMPLES_NACIONAL' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL' | 'MEI';
  cnaePrincipal: string | null;
  uf: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactWhatsapp: string | null;
  whatsappOptInAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ClientsListResponse = {
  data: ClientRecord[];
  meta: PaginatedMeta;
};

export type ClientAssignment = {
  id: string;
  tenantId: string;
  clientId: string;
  userId: string;
  assignedBy: string;
  createdAt: string;
  analyst: {
    id: string;
    name: string;
    email: string;
    role: string;
  };
};

export type TenantOverview = {
  clientsCount: number;
  usersCount: number;
  openFindings: number;
};

export type TenantUserRow = {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  emailVerifiedAt: string | null;
  inviteExpiresAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  invitePending: boolean;
};

export type TenantSettings = {
  id: string;
  name: string;
  openQueueEnabled: boolean;
  logoUrl: string | null;
  primaryColorHex: string | null;
};

export type BatchStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'PARTIAL_ERROR'
  | 'FAILED';

export type BatchRecord = {
  id: string;
  clientId: string | null;
  source: string;
  status: BatchStatus;
  competence: string;
  totalFiles: number;
  processedFiles: number;
  failedFiles: number;
  percent: number;
  avgRtcLatencyMs: number | null;
  errorSummary: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type BatchesListResponse = {
  data: BatchRecord[];
  meta: PaginatedMeta;
};

export type UploadBatchResponse = {
  batchId: string;
  status: 'QUEUED';
  clientId: string;
  competence: string;
  eventsUrl: string;
};

export type BatchProgressEvent = {
  batchId: string;
  status: BatchStatus;
  processedFiles: number;
  totalFiles: number;
  failedFiles: number;
  percent: number;
};

export type ParetoClientRow = {
  clientId: string;
  cnpj: string;
  razaoSocial: string;
  riskBrl: string;
  cumulativeRiskPercent: number;
  semaphore: Semaphore;
  openFindingsCount: number;
};

export type ParetoSummaryResponse = {
  competence: string;
  totalRiskBrl: string;
  totalInvoicesAudited: number;
  criticalCount: number;
  top80PercentClients: ParetoClientRow[];
  meta: FiscalDisclaimerMeta;
};

export type FindingSeverity =
  | 'CRITICAL'
  | 'HIGH'
  | 'MEDIUM'
  | 'LOW'
  | 'INFO';

export type FindingStatus =
  | 'OPEN'
  | 'IN_REVIEW'
  | 'MANUAL_REVIEW'
  | 'RESOLVED'
  | 'IGNORED';

export type FindingDetailsJson = {
  accessKey44?: string;
  itemNumber?: number;
  ncm?: string;
  vBC?: string;
  declared?: {
    cst?: string | null;
    cClassTrib?: string | null;
    cbsBrl?: string;
    ibsBrl?: string;
    vBC?: string;
  };
  recalculated?: {
    cst?: string | null;
    cClassTrib?: string | null;
    cbsBrl?: string;
    ibsBrl?: string;
    cbsRate?: string;
    ibsRate?: string;
    vBC?: string;
  };
  diffCbsBrl?: string;
  diffIbsBrl?: string;
  riskBrl?: string;
  rejectionCode?: string;
  errors?: unknown;
};

export type FiscalFinding = {
  id: string;
  clientId: string;
  invoiceId: string;
  invoiceItemId: string | null;
  competence: string;
  code: string;
  severity: FindingSeverity;
  status: FindingStatus;
  riskBrl: string;
  title: string;
  legalBasisRef: string;
  legalBasisText: string | null;
  fiscalRuleVersionId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  detailsJson: FindingDetailsJson | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type ParetoFindingsResponse = {
  data: FiscalFinding[];
  meta: PaginatedMeta & FiscalDisclaimerMeta;
};

export type UpdateFindingStatusResponse = {
  id: string;
  status: FindingStatus;
  resolvedBy: string | null;
  resolvedAt: string | null;
};

export type CatalogApprovalStatus =
  | 'PENDING_AI'
  | 'AI_SUGGESTED'
  | 'APPROVED'
  | 'MANUAL_REVIEW';

export type CatalogItem = {
  id: string;
  clientId: string;
  ncm: string;
  cfopDefault: string | null;
  sampleDescription: string;
  suggestedCst: string | null;
  suggestedCclasstrib: string | null;
  aiConfidence: number | null;
  aiExplanation: string | null;
  legalBasisRef: string | null;
  approvedCst: string | null;
  approvedCclasstrib: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  status: CatalogApprovalStatus;
  fiscalRuleVersionId: string | null;
  occurrencesCount: number;
  totalVolumeBrl: string;
};

export type CatalogListResponse = {
  data: CatalogItem[];
  meta: PaginatedMeta & {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type AiClassifySuggestion = {
  chosenCst: string;
  chosenCclasstrib: string;
  confidence: number;
  legalBasisRef: string;
  explanationPtBr: string;
  needsManualReview: boolean;
};

export type ClassifyUnitResponse = {
  catalogId: string;
  status: CatalogApprovalStatus;
  suggestion: AiClassifySuggestion | null;
  cacheHit: boolean;
  credits: number;
  llmCalls: number;
  candidates: Array<{
    cst: string;
    cclasstrib: string;
    legalBasisRef?: string;
  }>;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type ClassifyBatchAcceptedResponse = {
  accepted: true;
  jobId: string;
  catalogCount: number;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type ClassifyResponse =
  | ClassifyUnitResponse
  | ClassifyBatchAcceptedResponse;

export type ApproveCatalogResponse = {
  id: string;
  status: 'APPROVED';
  approvedCst: string | null;
  approvedCclasstrib: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type AiExplainFindingDraft = {
  plainExplanationPtBr: string;
  actionChecklist: string[];
  whatsappDraftPtBr: string;
  emailSubjectPtBr: string;
};

export type ExplainFindingResponse = {
  findingId: string;
  draft: AiExplainFindingDraft;
  sent: false;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type AiPricingExplanation = {
  categorySummaryPtBr: string;
  bulletPoints: string[];
};

export type ExplainPricingResponse = {
  simulationId: string;
  explanation: AiPricingExplanation;
  persisted: boolean;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type PricingKeepPriceResult = {
  pFinal2027: string;
  pBase2027: string;
  cbs2027: string;
  ibs2027: string;
  margemResultante: string;
};

export type PricingItemResult = {
  codigoProduto: string;
  descricao: string;
  ncm: string;
  cClassTrib: string;
  pAtual: string;
  rlAtual: string;
  cLiqAtual: string;
  mAlvo: string;
  cf: string;
  rlNec: string;
  pBase2027: string;
  baseIva: string;
  cbs2027: string;
  ibs2027: string;
  pFinal2027: string;
  variacaoPrecoPct: string;
  margemPreservada: string;
  tributosAtuaisPorDentroPct: string;
  keepPrice: PricingKeepPriceResult;
  tCbs2027: string;
  tIbs2027: string;
  tIcms2027: string;
};

export type PricingSimulateResponse = {
  id: string;
  clientId: string;
  competence: string;
  title: string;
  scenario: 'PRESERVE_MARGIN' | 'KEEP_PRICE';
  items: PricingItemResult[];
  createdAt: string;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type PricingSimulationsListResponse = {
  data: Array<{
    id: string;
    clientId: string;
    competence: string;
    title: string;
    fiscalRuleVersionId: string;
    createdAt: string;
    resultJson: unknown;
  }>;
  meta: PaginatedMeta & {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    disclaimer: string;
  };
};

export type SimplesSideResult = {
  resultadoBrl: string;
  dasBrl: string;
  cbsSnBrl: string;
  ibsSnBrl: string;
  creditoB2bBrl: string;
  custoB2bBrl: string;
};

export type RegularSideResult = {
  resultadoBrl: string;
  deltaResultadoBrl: string;
  dasResidualBrl: string;
  cbsDebitoBrl: string;
  ibsDebitoBrl: string;
  cbsCreditoBrl: string;
  ibsCreditoBrl: string;
  creditoB2bBrl: string;
  custoB2bBrl: string;
  deltaCustoB2bBrl: string;
};

export type SimplesCompareResponse = {
  id: string;
  clientId: string;
  referenceYear: number;
  premises: {
    faturamentoBrl: string;
    comprasComCreditoBrl: string;
    outrosCustosBrl: string;
    aliquotaEfetivaDas: string;
    pCbsSn: string;
    pIbsSn: string;
    percentualClientesB2b: string;
    tCbsRegular: string;
    tIbsRegular: string;
  };
  simples: SimplesSideResult;
  regular: RegularSideResult;
  versions: {
    fiscalRuleVersionId: string;
    simplesEngineVersion: string;
    regularEngineVersion: string;
  };
  createdAt: string;
  meta: {
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    rtcSimplesVersion: string;
    disclaimer: string;
    simplesEngineVersion: string;
    regularEngineVersion: string;
    /** mock | http | sandbox | homolog — origem do motor RTC. */
    engineMode?: string;
  };
};

export type ReconciliationRowStatus =
  | 'CONCILIADA'
  | 'DIVERGENTE'
  | 'AUSENTE_NO_SISTEMA';

export type ReconciliationRowResult = {
  chave: string;
  status: ReconciliationRowStatus;
  apuradoCbsBrl: string;
  declaradoCbsBrl: string | null;
  diffBrl: string | null;
  riskBrl: string;
  reason?: string;
  competenceSistema?: string | null;
};

export type ReconciliationSummary = {
  sourceKind: 'debitos' | 'creditos';
  fiscalRuleVersionId: string;
  matchedCount: number;
  divergentCount: number;
  missingInSystemCount: number;
  totalRiskBrl: string;
  rows: ReconciliationRowResult[];
  naoCruzaveis: Array<{ chave: string; motivo: string }>;
  foraDoEstabelecimento: Array<{ chave: string; cnpjChave: string }>;
  ausentesNaApuracao: Array<{
    chave: string;
    declaradoCbsBrl: string;
    competence: string;
  }>;
};

export type CbsReconciliationCreateResponse = {
  id: string;
  clientId: string;
  competence: string;
  matchedCount: number;
  divergentCount: number;
  missingInSystemCount: number;
  totalRiskBrl: string;
  summary: ReconciliationSummary;
  createdAt: string;
  meta: FiscalDisclaimerMeta;
};

export type ReconciliationListItem = {
  id: string;
  clientId: string;
  cnpj: string;
  razaoSocial: string;
  competence: string;
  matchedCount: number;
  divergentCount: number;
  missingInSystemCount: number;
  totalRiskBrl: string;
  createdAt: string;
  createdBy: string;
};

export type ReconciliationListResponse = {
  data: ReconciliationListItem[];
  meta: PaginatedMeta & FiscalDisclaimerMeta;
};

export type ReportTypeName =
  | 'APURACAO_ASSISTIDA_PDF'
  | 'PRECIFICACAO_2027_PDF'
  | 'PRECIFICACAO_2027_ERP_CSV'
  | 'PRECIFICACAO_2027_ERP_XLSX'
  | 'SIMPLES_VS_REGULAR_PDF';

export type ReportDeliveryStatus =
  | 'QUEUED'
  | 'GENERATED'
  | 'SENT_WHATSAPP'
  | 'SENT_EMAIL'
  | 'DOWNLOADED';

export type ReportAuthor = {
  name: string | null;
  email: string | null;
};

export type ReportListItem = {
  id: string;
  clientId: string;
  competence: string;
  type: ReportTypeName;
  title: string;
  version: number;
  deliveryStatus: ReportDeliveryStatus;
  /**
   * Código interno de falha terminal na geração (ex.: TENANT_PAST_DUE).
   * Presente com deliveryStatus ainda QUEUED (enum sem FAILED). A UI mapeia
   * via `reportGenerationErrorLabel` — nunca exibir o código cru.
   */
  generationError?: string | null;
  fiscalRuleVersionId: string;
  /** Rótulo amigável (data de vigência / notes); UUID fica só em detalhe técnico. */
  fiscalRuleLabel?: string;
  generatedBy: ReportAuthor;
  createdAt: string;
};

export type ReportListResponse = {
  data: ReportListItem[];
  meta: PaginatedMeta & FiscalDisclaimerMeta;
};

export type GenerateReportAccepted = {
  accepted: true;
  reportId: string;
  jobId: string;
  meta: FiscalDisclaimerMeta;
};

export type ReportPreviewResponse = {
  id: string;
  title: string;
  type: ReportTypeName;
  competence: string;
  version: number;
  deliveryStatus: ReportDeliveryStatus;
  generationError?: string | null;
  whiteLabel: {
    tenantName: string;
    logoUrl: string | null;
    primaryColorHex: string;
  };
  kpis: Array<{ label: string; value: string }>;
  bodyLines: string[];
  notices: string[];
  aiSummaryText: string | null;
  fiscalRuleVersionId: string;
  fiscalRuleLabel?: string;
  generatedBy?: ReportAuthor;
  meta: {
    fiscalRuleVersionId: string;
    disclaimer: string;
  };
};

export type ReportDownloadResponse = {
  reportId: string;
  url: string;
  expiresInSeconds: number;
  meta: {
    fiscalRuleVersionId: string;
    disclaimer: string;
  };
};

export type IntegrationProviderName =
  | 'SIEG'
  | 'QIVE'
  | 'FOCUS_NFE'
  | 'NUVEM_FISCAL'
  | 'WHATSAPP_META';

export type IntegrationPublic = {
  id: string;
  provider: IntegrationProviderName;
  label: string;
  clientId: string | null;
  lastNsu: string | null;
  active: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IntegrationListResponse = {
  data: IntegrationPublic[];
};

export type IntegrationSyncAccepted = {
  accepted: true;
  jobId: string;
  captureJobId: string;
};

export type CaptureJobListItem = {
  id: string;
  clientId: string | null;
  credentialId: string | null;
  status: string;
  cursorBefore: string | null;
  cursorAfter: string | null;
  docsFound: number | null;
  docsImported: number | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
};

export type CaptureJobListResponse = {
  data: CaptureJobListItem[];
  meta: PaginatedMeta;
};

export type NotificationChannelName = 'WHATSAPP' | 'EMAIL';

export type NotificationPreviewResponse = {
  id: string;
  channel: NotificationChannelName;
  templateName: string;
  recipient: string;
  bodyPreview: string;
  status: 'PENDING_CONFIRMATION';
  meta: { disclaimer: string };
};

export type NotificationConfirmSendResponse = {
  id: string;
  status: 'QUEUED';
  confirmedBy: string;
  confirmedAt: string | null;
  jobId: string;
};

export type NotificationListItem = {
  id: string;
  clientId: string;
  channel: string;
  templateName: string;
  recipient: string;
  bodyPreview: string;
  status: string;
  providerMessageId: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  sentAt: string | null;
  errorMessage: string | null;
  createdAt: string;
};

export type NotificationListResponse = {
  data: NotificationListItem[];
  meta: PaginatedMeta & { disclaimer: string };
};
