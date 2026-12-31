import type { AdminPatchTenantPlanRequest } from '@saas-fiscal/shared';

import { apiRequest } from './client';

export type AdminDashboardResponse = {
  mrrCents: number;
  tenants: {
    active: number;
    trial: number;
    delinquent: number;
    pastDue: number;
    suspended: number;
  };
  usage: {
    xmlsMonth: number;
    aiCreditsMonth: number;
    monthStart: string;
    monthEnd: string;
  };
  queues: Array<{
    name: string;
    waiting: number;
    active: number;
    failed: number;
    delayed?: number;
    paused?: boolean;
  }>;
};

export type AdminTenantRow = {
  id: string;
  name: string;
  slug: string;
  cnpj: string;
  status: string;
  trialEndsAt: string | null;
  plan: {
    code: string;
    name: string;
    priceCents: number;
    maxClients: number;
    maxXmlsMonth: number;
    maxAiCredits: number;
    active: boolean;
  };
  subscription: {
    status: string;
    currentPeriodEnd: string | null;
    asaasLinked: boolean;
  } | null;
  effectiveLimits: {
    maxClients: number;
    maxXmlsMonth: number;
    maxAiCredits: number;
    overridden: boolean;
  };
  usage: {
    clients: number;
    xmlsMonth: number;
    aiCreditsMonth: number;
    competence: string;
  };
  suspension: {
    reason: string | null;
    at: string | null;
  } | null;
  /** Sem assinatura vigente (CANCELED ou inexistente); Dono precisa de novo checkout. */
  requiresNewCheckout?: boolean;
};

export type AdminTenantsListResponse = {
  data: AdminTenantRow[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export type PatchTenantPlanRequest = AdminPatchTenantPlanRequest;

export type AdminPlanRow = {
  id: string;
  code: string;
  name: string;
  priceCents: number;
  maxClients: number;
  maxXmlsMonth: number;
  maxAiCredits: number;
  featuresJson: unknown;
  active: boolean;
  tenantsCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminPlansListResponse = {
  data: AdminPlanRow[];
};

export type CreateAdminPlanRequest = {
  code: string;
  name: string;
  priceCents: number;
  maxClients: number;
  maxXmlsMonth: number;
  maxAiCredits: number;
  featuresJson?: unknown;
  active?: boolean;
};

export type PatchAdminPlanRequest = {
  name?: string;
  priceCents?: number;
  maxClients?: number;
  maxXmlsMonth?: number;
  maxAiCredits?: number;
  featuresJson?: unknown;
  active?: boolean;
};

export type AdminEstablishmentRow = {
  clientId: string;
  tenantId: string;
  tenantName: string;
  cnpj: string;
  razaoSocial: string;
  establishmentType: 'MATRIZ' | 'FILIAL';
  captureSource: string | null;
  xmlsProcessedMonth: number;
  lastBatchId: string | null;
  lastBatchStatus: string | null;
  lastBatchAt: string | null;
  avgRtcLatencyMs: number | null;
  aiCreditsMonth: number;
  queueErrorsCount: number;
};

export type AdminEstablishmentsResponse = {
  data: AdminEstablishmentRow[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export type AdminEstablishmentErrorRow = {
  kind: 'BATCH' | 'CAPTURE_JOB';
  id: string;
  status: string;
  source: string | null;
  errorMessage: string | null;
  totalFiles?: number;
  failedFiles?: number;
  createdAt: string;
  finishedAt: string | null;
};

export type AdminEstablishmentErrorsResponse = {
  data: AdminEstablishmentErrorRow[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export type AdminAuditLogRow = {
  id: string;
  actorType: string;
  actorId: string | null;
  tenantId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  payloadJson: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
};

export type AdminAuditLogsResponse = {
  data: AdminAuditLogRow[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

export const adminApi = {
  dashboard(signal?: AbortSignal) {
    return apiRequest<AdminDashboardResponse>('/api/admin/dashboard', {
      realm: 'platform',
      signal,
    });
  },

  listTenants(
    params: {
      page?: number;
      pageSize?: number;
      search?: string;
      status?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.search) search.set('search', params.search);
    if (params.status) search.set('status', params.status);
    const qs = search.toString();
    return apiRequest<AdminTenantsListResponse>(
      `/api/admin/tenants${qs ? `?${qs}` : ''}`,
      { realm: 'platform', signal: params.signal },
    );
  },

  patchTenantPlan(tenantId: string, body: PatchTenantPlanRequest) {
    return apiRequest<AdminTenantRow>(`/api/admin/tenants/${tenantId}/plan`, {
      method: 'PATCH',
      body,
      realm: 'platform',
    });
  },

  listPlans(includeInactive = true, signal?: AbortSignal) {
    const qs = includeInactive
      ? '?includeInactive=true'
      : '?includeInactive=false';
    return apiRequest<AdminPlansListResponse>(`/api/admin/plans${qs}`, {
      realm: 'platform',
      signal,
    });
  },

  createPlan(body: CreateAdminPlanRequest) {
    return apiRequest<AdminPlanRow>('/api/admin/plans', {
      method: 'POST',
      body,
      realm: 'platform',
    });
  },

  patchPlan(id: string, body: PatchAdminPlanRequest) {
    return apiRequest<AdminPlanRow>(`/api/admin/plans/${id}`, {
      method: 'PATCH',
      body,
      realm: 'platform',
    });
  },

  deactivatePlan(id: string) {
    return apiRequest<AdminPlanRow>(`/api/admin/plans/${id}/deactivate`, {
      method: 'POST',
      realm: 'platform',
    });
  },

  activatePlan(id: string) {
    return apiRequest<AdminPlanRow>(`/api/admin/plans/${id}/activate`, {
      method: 'POST',
      realm: 'platform',
    });
  },

  listEstablishments(
    params: {
      page?: number;
      pageSize?: number;
      tenantId?: string;
      search?: string;
      source?: string;
      status?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.tenantId) search.set('tenantId', params.tenantId);
    if (params.search) search.set('search', params.search);
    if (params.source) search.set('source', params.source);
    if (params.status) search.set('status', params.status);
    const qs = search.toString();
    return apiRequest<AdminEstablishmentsResponse>(
      `/api/admin/establishments/processing${qs ? `?${qs}` : ''}`,
      { realm: 'platform', signal: params.signal },
    );
  },

  listEstablishmentErrors(
    clientId: string,
    params: {
      page?: number;
      pageSize?: number;
      scope?: 'month' | 'all';
      signal?: AbortSignal;
    } = {},
  ) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.scope) search.set('scope', params.scope);
    const qs = search.toString();
    return apiRequest<AdminEstablishmentErrorsResponse>(
      `/api/admin/establishments/${clientId}/errors${qs ? `?${qs}` : ''}`,
      { realm: 'platform', signal: params.signal },
    );
  },

  reprocessBatch(batchId: string) {
    return apiRequest<{
      batchId: string;
      status: string;
      reprocessCount: number;
      source: string;
    }>(`/api/admin/batches/${batchId}/reprocess`, {
      method: 'POST',
      realm: 'platform',
    });
  },

  listAuditLogs(
    params: {
      page?: number;
      pageSize?: number;
      tenantId?: string;
      actorType?: string;
      action?: string;
      from?: string;
      to?: string;
      signal?: AbortSignal;
    } = {},
  ) {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.tenantId) search.set('tenantId', params.tenantId);
    if (params.actorType) search.set('actorType', params.actorType);
    if (params.action) search.set('action', params.action);
    if (params.from) search.set('from', params.from);
    if (params.to) search.set('to', params.to);
    const qs = search.toString();
    return apiRequest<AdminAuditLogsResponse>(
      `/api/admin/audit-logs${qs ? `?${qs}` : ''}`,
      { realm: 'platform', signal: params.signal },
    );
  },
};
