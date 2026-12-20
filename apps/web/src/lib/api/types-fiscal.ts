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
