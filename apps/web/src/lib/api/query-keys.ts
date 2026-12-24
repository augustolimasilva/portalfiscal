/** Chaves TanStack Query namespaced por tenant (e filtros). */
export const queryKeys = {
  me: (tenantId: string) => ['auth-me', tenantId] as const,
  clients: (tenantId: string, page: number, pageSize: number) =>
    ['clients', tenantId, page, pageSize] as const,
  clientAssignments: (tenantId: string, clientId: string) =>
    ['client-assignments', tenantId, clientId] as const,
  tenantsOverview: (tenantId: string) =>
    ['tenants-overview', tenantId] as const,
  tenantsUsers: (tenantId: string) => ['tenants-users', tenantId] as const,
  batches: (
    tenantId: string,
    filters: { clientId?: string; competence?: string; page?: number },
  ) => ['batches', tenantId, filters] as const,
  paretoSummary: (
    tenantId: string,
    competence: string,
    clientId?: string,
  ) => ['pareto-summary', tenantId, competence, clientId ?? null] as const,
  paretoFindings: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['pareto-findings', tenantId, filters] as const,
  catalog: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['catalog', tenantId, filters] as const,
  pricingSimulations: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['pricing-simulations', tenantId, filters] as const,
  reconciliations: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['reconciliations', tenantId, filters] as const,
  reports: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['reports', tenantId, filters] as const,
  reportPreview: (tenantId: string, reportId: string) =>
    ['report-preview', tenantId, reportId] as const,
  integrations: (tenantId: string) => ['integrations', tenantId] as const,
  captureJobs: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['capture-jobs', tenantId, filters] as const,
  notifications: (
    tenantId: string,
    filters: Record<string, string | number | undefined>,
  ) => ['notifications', tenantId, filters] as const,
};
