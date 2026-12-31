# 02 — Contratos de API REST (App Escritório, Backoffice Admin, API Pública v1 e Validador)

Este documento especifica todos os endpoints REST da **v1** do **SaaS Fiscal IBS/CBS**, seus guards de autenticação/RBAC, payloads TypeScript de Request/Response, envelope padrão de erros, paginação e formato de assinatura HMAC-SHA256 de webhooks.

---

## 1. Convenções Globais

### 1.1 Formato Padrão de Erro (HTTP 4xx / 5xx)

```typescript
export interface ApiErrorResponse {
  code: string;         // Ex.: "AUTH_INVALID_CREDENTIALS", "TENANT_QUOTA_EXCEEDED", "CLIENT_NOT_ASSIGNED"
  message: string;      // Mensagem clara em pt-BR segura para exibir ao usuário
  details?: unknown;    // Erros de validação Zod por campo ou contexto técnico seguro
  correlationId: string; // UUID propagado do header X-Correlation-Id e logado no Pino
}
```

### 1.2 Paginação Padrão

Query params aceitos: `?page=1&pageSize=20&sortBy=createdAt&sortOrder=desc`.

```typescript
export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}
```

### 1.3 Metadado Obrigatório de Blindagem Jurídica (CRC)

Toda resposta fiscal, simulação, relatório ou sugestão de IA inclui:

```typescript
export interface FiscalDisclaimerMeta {
  fiscalRuleVersionId: string;
  rtcRegularVersion: string;
  disclaimer: string; // "Ferramenta auxiliar de apoio à gestão fiscal... sujeita à validação obrigatória do contador (CRC)."
}
```

### 1.4 Guards e Papéis (RBAC)

- `TenantAuthGuard`: valida Access Token JWT do escritório (`fp_access` cookie HttpOnly ou `Authorization: Bearer`), injeta `{ userId, tenantId, role, impersonationId? }` e aplica bloqueio `READ_ONLY` se impersonado.
- `RolesGuard(...roles)`: restringe por `TENANT_OWNER | FISCAL_ADMIN | FISCAL_ANALYST | VIEWER`.
- `ClientScopeGuard`: para `FISCAL_ANALYST`, valida que `clientId` está em `client_assignments` (salvo se `tenant.openQueueEnabled === true`), retornando `403 CLIENT_NOT_ASSIGNED` caso contrário.
- `PlatformAuthGuard`: valida JWT de `platform_users` + exige `totpVerified: true` em todas as rotas `/api/admin/*`.
- `ApiKeyGuard`: valida header `X-API-Key`, verifica hash em `api_keys`, escopo exigido e rate limit no Redis.

---

## 2. Superfície 1 — Auth & Portal do Escritório (`/api/*`)

### 2.1 Autenticação do Escritório (`/api/auth/*`)

| Método | Rota | Guard / Roles | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Público | Cria `Tenant` (em `TRIAL` 14 dias) + primeiro `TenantUser` (`TENANT_OWNER`). Usa o plano `starter` criado pela migration de dados; se o `starter` não existir, 503 `INTERNAL_ERROR` com mensagem clara em português, sem criar plano. |
| `POST` | `/api/auth/login` | Público | Resolve o usuário por e-mail via `auth_lookup_tenant_user_by_email` (antes de existir `app.tenant_id`), valida Argon2id e, se 2FA ativo, retorna `{ requires2fa: true, challengeToken }`; senão seta cookies HttpOnly. Se o mesmo e-mail existir em mais de um escritório e `tenantSlug` não vier no body, responde `409 AUTH_TENANT_SELECTION_REQUIRED`. |
| `POST` | `/api/auth/2fa/verify` | Público (com `challengeToken`) | Valida código TOTP de 6 dígitos e emite sessão. |
| `POST` | `/api/auth/refresh` | Cookie `fp_refresh` | Resolve o hash do refresh via função `SECURITY DEFINER`, rotaciona o token e, em reuso, revoga todas as sessões. |
| `POST` | `/api/auth/logout` | `TenantAuthGuard` | Invalida refresh token e limpa cookies. |
| `GET` | `/api/auth/me` | `TenantAuthGuard` | Retorna perfil, role, limites do plano, `openQueueEnabled` e banner de impersonação se ativo. |
| `POST` | `/api/auth/invites/accept` | Público | Resolve o convite pelo hash do token via função `SECURITY DEFINER`, depois grava a senha Argon2id já no contexto RLS do `tenant_id` encontrado. |

```typescript
// POST /api/auth/register — Request
export interface RegisterTenantRequest {
  officeName: string;
  cnpj: string;          // 14 dígitos numéricos
  ownerName: string;
  crcNumber?: string;
  email: string;
  password: string;      // mínimo 10 chars
}

// POST /api/auth/login — Request
export interface LoginTenantRequest {
  email: string;
  password: string;
  tenantSlug?: string;   // obrigatório quando o e-mail existe em mais de um escritório
}

// GET /api/auth/me — Response
export interface AuthMeResponse {
  user: { id: string; name: string; email: string; role: TenantRole; crcNumber?: string; totpEnabled: boolean };
  tenant: {
    id: string; name: string; cnpj: string; status: TenantStatus;
    openQueueEnabled: boolean; planCode: string;
    accessLevel: 'FULL' | 'READ_ONLY' | 'BLOCKED';
  };
  quotas: { clientsUsed: number; clientsMax: number; xmlsMonthUsed: number; xmlsMonthMax: number; aiCreditsUsed: number; aiCreditsMax: number };
  impersonation?: { id: string; platformUserName: string; mode: 'READ_ONLY' | 'DIAGNOSTIC_RETRY'; expiresAt: string; reason: string };
}
```

### 2.2 Gestão de Equipe, Carteira e Plano (Exclusivo `TENANT_OWNER`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/tenants/overview` | `TENANT_OWNER` | Visão gerencial: risco total da carteira, SLA e progresso por analista. |
| `GET` | `/api/tenants/users` | `TENANT_OWNER` | Lista membros e convites pendentes. |
| `POST` | `/api/tenants/users/invite` | `TENANT_OWNER` | Envia convite por e-mail (token 48h) com role. |
| `PATCH` | `/api/tenants/settings` | `TENANT_OWNER` | Altera `openQueueEnabled`, logo white-label e cor primária. |
| `GET` | `/api/tenants/billing` | `TENANT_OWNER` | Plano, limites efetivos, cotas do mês (`America/Sao_Paulo`), faturas Asaas (`nfseUrl`), planos ativos. |
| `POST` | `/api/tenants/billing/checkout` | `TENANT_OWNER` | Cria/atualiza assinatura Asaas (`PIX`/`BOLETO`/`CREDIT_CARD`). Mesmo plano `ACTIVE` → 409 `SUBSCRIPTION_ALREADY_ACTIVE`. |
| `POST` | `/api/billing/asaas/webhook` | público (header `asaas-access-token`) | Webhook Asaas; token em tempo constante; 200 após dedupe; processamento assíncrono. |

```typescript
// GET /api/tenants/billing → 200
export interface BillingResponse {
  plan: { code: string; name: string; priceCents: number; maxClients: number; maxXmlsMonth: number; maxAiCredits: number };
  effectiveLimits: { maxClients: number; maxXmlsMonth: number; maxAiCredits: number; overridden: boolean };
  tenantStatus: TenantStatus;
  trialEndsAt: string | null;
  subscription: { status: 'ACTIVE'|'OVERDUE'|'TRIAL'|'CANCELED'; currentPeriodEnd: string | null } | null;
  quotas: AuthMeResponse['quotas'];
  invoices: Array<{ id: string; status: string; valueCents: number; dueDate: string; invoiceUrl: string | null; nfseUrl: string | null }>;
  availablePlans: Array<{ code: string; name: string; priceCents: number; maxClients: number; maxXmlsMonth: number; maxAiCredits: number }>;
}
// POST /api/tenants/billing/checkout { planCode, billingType } → 200 { invoiceUrl, asaasSubId }
//
// Limites efetivos: PlanLimitsService lê tenants.limit_overrides_json + plano do tenant
// (com ou sem assinatura). Override só plataforma (PlatformPrisma + audit TENANT_LIMITS_*).
```

**Status do tenant (política `TenantAccessPolicy`):**
- `FULL`: `ACTIVE`, `TRIAL` vigente, `CANCELED` com `current_period_end` futuro.
- `READ_ONLY` (`PAST_DUE` / trial expirado): leituras OK; escritas → 403 `TENANT_PAST_DUE`; OWNER mantém billing/checkout.
- `BLOCKED` (`SUSPENDED` / `CANCELED` sem período): 403 `TENANT_ACCESS_DENIED`; OWNER mantém `/api/auth/me`, billing, checkout e logout.

### 2.3 Estabelecimentos (CNPJs) e Atribuições (`/api/clients/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/clients` | Todos (`FISCAL_ANALYST` filtrado por `client_assignments`) | Lista estabelecimentos paginados com KPIs de risco. |
| `POST` | `/api/clients` | `TENANT_OWNER`, `FISCAL_ADMIN` | Cadastra novo estabelecimento (valida cota do plano). |
| `GET` | `/api/clients/:id` | Todos + `ClientScopeGuard` | Detalhes do estabelecimento e resumo de lotes. |
| `PATCH` | `/api/clients/:id` | `TENANT_OWNER`, `FISCAL_ADMIN` | Atualiza regime tributário, contatos e opt-in WhatsApp. |
| `DELETE` | `/api/clients/:id` | `TENANT_OWNER` | Soft/hard delete do estabelecimento (auditado). |
| `GET` | `/api/clients/:id/assignments` | `TENANT_OWNER`, `FISCAL_ADMIN` | Lista analistas atribuídos ao CNPJ. |
| `POST` | `/api/clients/:id/assignments` | `TENANT_OWNER`, `FISCAL_ADMIN` | Atribui `{ userId }` ao CNPJ. |
| `DELETE` | `/api/clients/:id/assignments/:userId` | `TENANT_OWNER`, `FISCAL_ADMIN` | Remove atribuição do analista. |

### 2.4 Ingestão de Lotes XML (`/api/batches/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/batches/upload` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Multipart ZIP/XML (até 5.000 XMLs). Salva no R2, cria `xml_batches` e enfileira `xml-ingest`. Retorna `202 Accepted`. |
| `GET` | `/api/batches` | Todos (escopo de carteira) | Lista lotes por cliente, competência e status. |
| `GET` | `/api/batches/:id` | Todos + `ClientScopeGuard` | Status detalhado do lote (progresso, erros, latência RTC). |
| `GET` | `/api/batches/:id/events` | Todos + `ClientScopeGuard` | Stream **SSE** com progresso em tempo real (`processedFiles`, `totalFiles`, `status`). |

```typescript
// POST /api/batches/upload — Response (202 Accepted)
export interface UploadBatchResponse {
  batchId: string;
  status: 'QUEUED';
  clientId: string;
  competence: string; // "2026-12"
  eventsUrl: string;  // "/api/batches/{batchId}/events"
}
```

### 2.5 Prioridades & Achados Fiscais (`/api/prioridades/*`)

Rotas canônicas sob `/api/prioridades/*`. O alias `/api/pareto/*` permanece durante a transição até o PR de frontend.

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/prioridades/summary` | Todos (escopo de carteira) | Ranking dos clientes/itens que representam 80% do R$ em risco por competência. |
| `GET` | `/api/prioridades/findings` | Todos (escopo de carteira) | Lista paginada de `fiscal_findings` ordenada por `riskBrl DESC`, com `legalBasisRef`. |
| `PATCH` | `/api/prioridades/findings/:id/status` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Marca achado como `IN_REVIEW`, `RESOLVED` ou `IGNORED` (gravado em `audit_logs`). |

```typescript
// GET /api/prioridades/summary?competence=2026-12&clientId=... — Response
export interface ParetoSummaryResponse {
  competence: string;
  totalRiskBrl: string;           // Decimal string "48250.90"
  totalInvoicesAudited: number;
  criticalCount: number;
  top80PercentClients: Array<{
    clientId: string;
    cnpj: string;
    razaoSocial: string;
    riskBrl: string;
    cumulativeRiskPercent: number;
    semaphore: 'RED' | 'AMBER' | 'GREEN';
    openFindingsCount: number;
  }>;
  meta: FiscalDisclaimerMeta;
}
```

### 2.6 Catálogo de Produtos & Copiloto IA (`/api/catalog/*` e `/api/ai/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/catalog` | Todos (escopo de carteira) | Lista `client_product_catalog` por `clientId`, `ncm`, `status`. |
| `POST` | `/api/ai/classify/cclasstrib` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Dispara classificação RAG restrito (unitária ou lote via BullMQ `ai-classify`). |
| `POST` | `/api/ai/suggestions/:catalogId/approve` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Aprova ou corrige `approvedCst` / `approvedCclasstrib` e grava em `audit_logs`. |
| `POST` | `/api/ai/findings/:id/explain` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Tradutor de erro em português claro + rascunho de mensagem WhatsApp/e-mail. |
| `POST` | `/api/ai/reports/:id/executive-summary` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Gera texto executivo a partir dos agregados numéricos já calculados. |
| `POST` | `/api/ai/pricing/:id/explain` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Gera nota explicativa por categoria da simulação de precificação 2027. |

```typescript
// POST /api/ai/suggestions/:catalogId/approve — Request
export interface ApproveCatalogSuggestionRequest {
  approvedCst: string;
  approvedCclasstrib: string;
  comment?: string;
}
```

### 2.7 Simuladores (`/api/pricing/*` e `/api/simples/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/pricing/simulate` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Executa cálculo determinístico "por dentro → por fora" 2027 e persiste em `pricing_simulations`. |
| `GET` | `/api/pricing/simulations` | Todos (escopo de carteira) | Lista simulações salvas do cliente. |
| `GET` | `/api/pricing/simulations/:id/export` | Todos + `ClientScopeGuard` | Exporta `?format=pdf|csv|xlsx` (planilha pronta para importar no ERP). |
| `POST` | `/api/simples/compare` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Chama os 2 sidecars RTC (Simples + Regular) e persiste em `simples_simulations`. |
| `GET` | `/api/simples/simulations/:id/pdf` | Todos + `ClientScopeGuard` | Gera/baixa PDF comparativo Simples vs. Regular. |

### 2.8 Apuração Assistida (`/api/reconciliations/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/reconciliations/cbs` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Upload do JSON oficial da Apuração Assistida CBS; cruza por `access_key_44` e gera divergências. |
| `GET` | `/api/reconciliations` | Todos (escopo de carteira) | Lista batimentos realizados por CNPJ/competência. |

### 2.9 Central de Relatórios (`/api/reports/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/reports` | Todos (escopo de carteira) | Histórico versionado filtrado por `clientId`, `competence`, `type`. |
| `POST` | `/api/reports/generate` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Enfileira geração de PDF white-label ou planilha ERP (`report-pdf`). |
| `GET` | `/api/reports/:id/preview` | Todos + `ClientScopeGuard` | Retorna dados estruturados + texto executivo para prévia interativa na tela. |
| `GET` | `/api/reports/:id/download` | Todos + `ClientScopeGuard` | Retorna URL pré-assinada (5 min) do R2 e registra `REPORT_DOWNLOADED` em `audit_logs`. Relatório `QUEUED` ou sem arquivo no storage → **409** `REPORT_NOT_READY` (sem URL, sem auditoria, sem mudança de status). Usuário do escritório (exceto `VIEWER`): `GENERATED` → `DOWNLOADED` (update condicional); `SENT_WHATSAPP` / `SENT_EMAIL` / `DOWNLOADED` permanecem. `VIEWER` e impersonação (`READ_ONLY` / `DIAGNOSTIC_RETRY`) entregam o arquivo **sem** alterar `delivery_status`. Em impersonação a auditoria usa `actor_type = PLATFORM_USER` + `payload_json.impersonationId`. Restrição da #39: a promoção para `DOWNLOADED` só ocorre nessas condições. Falha ao conferir/assinar no storage → **502** `STORAGE_ERROR`. |

### 2.10 Integrações de Captura e Alertas (`/api/integrations/*` e `/api/notifications/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` | `/api/integrations` | `TENANT_OWNER`, `FISCAL_ADMIN` | Lista integrações configuradas (nunca retorna segredos descriptografados). |
| `POST` | `/api/integrations` | `TENANT_OWNER`, `FISCAL_ADMIN` | Criptografa credenciais (AES-256-GCM) para SIEG, Qive, Focus NFe, Nuvem Fiscal ou WhatsApp. |
| `POST` | `/api/integrations/:id/sync` | `TENANT_OWNER`, `FISCAL_ADMIN` | Dispara job `capture-sync` incremental por NSU. |
| `GET` | `/api/integrations/capture-jobs` | `TENANT_OWNER`, `FISCAL_ADMIN` | Histórico de execuções de captura automática. |
| `POST` | `/api/notifications/preview` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Monta prévia da mensagem (template aprovado Meta ou e-mail) em `PENDING_CONFIRMATION`. |
| `POST` | `/api/notifications/:id/confirm-send` | `TENANT_OWNER`, `FISCAL_ADMIN`, `FISCAL_ANALYST` + `ClientScopeGuard` | Confirmação humana obrigatória: grava `confirmedBy` e enfileira envio (`whatsapp-send`). |
| `GET` | `/api/notifications` | Todos (escopo de carteira) | Histórico de envios por cliente. |

### 2.11 API Keys e Webhooks do Escritório (`/api/api-keys/*` e `/api/webhooks/*`)

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `GET` / `POST` / `DELETE` | `/api/api-keys` | Exclusivo `TENANT_OWNER` | Gerencia chaves `X-API-Key` (chave bruta exibida só na criação). |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/webhooks` | Exclusivo `TENANT_OWNER` | Configura URLs e eventos de webhooks HMAC-SHA256. |
| `GET` | `/api/webhooks/:id/deliveries` | Exclusivo `TENANT_OWNER` | Histórico de entregas, HTTP status e retries. |

---

## 3. Superfície 2 — Backoffice Interno & Mini-CRM (`/api/admin/*`)

Todas as rotas exigem `PlatformAuthGuard` (JWT de `platform_users` + 2FA TOTP verificado).

| Método | Rota | Roles Permitidos | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/admin/auth/login` | Público (admin) | Autentica `platform_users` e exige etapa 2FA. |
| `POST` | `/api/admin/auth/2fa` | `challengeToken` | Valida TOTP obrigatório e emite sessão `/admin`. |
| `GET` | `/api/admin/dashboard` | Todos `PLATFORM_*` | MRR (`mrrCents` = soma de `plans.price_cents` das assinaturas `ACTIVE`; status do tenant não entra — `SUSPENDED` com `ACTIVE` conta), escritórios ativos/trials/inadimplentes, XMLs do mês, consumo de IA e saúde das filas BullMQ (sem `webhook-deliver` nesta sprint). |
| `GET` | `/api/admin/tenants` | Todos `PLATFORM_*` | Lista escritórios com plano, status Asaas, uso vs. limites efetivos. |
| `PATCH` | `/api/admin/tenants/:id/plan` | `PLATFORM_SUPER_ADMIN` | Override de limites, plano, trial, suspensão/reativação (incl. `CANCELED`); sem Asaas; auditado. |
| `GET` | `/api/admin/plans` | Todos `PLATFORM_*` | Catálogo de planos (`?includeInactive=`, padrão `true`). |
| `POST` / `PATCH` | `/api/admin/plans` / `/api/admin/plans/:id` | `PLATFORM_SUPER_ADMIN` | Cria/altera plano (sem DELETE físico). |
| `POST` | `/api/admin/plans/:id/activate` / `deactivate` | `PLATFORM_SUPER_ADMIN` | Ativa/desativa plano (grandfathering de assinaturas existentes). |
| `GET` | `/api/admin/establishments/processing` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | **RF-24:** Monitoramento operacional por estabelecimento (CNPJ matriz/filial). |
| `GET` | `/api/admin/establishments/:clientId/errors` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | Detalhe de erros de lote/captura do estabelecimento (sem XML). |
| `POST` | `/api/admin/batches/:id/reprocess` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | Reenfileira lote com erro/travado e grava `BATCH_REPROCESSED`. |
| `GET` / `POST` / `PATCH` | `/api/admin/leads` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SALES_CS` | Mini-CRM — **Sprint 6**. |
| `POST` | `/api/admin/impersonate/:tenantId` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | Cria sessão de impersonação auditada (30 min, `READ_ONLY` padrão). |
| `POST` | `/api/admin/impersonate/end` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | Encerra impersonação antecipadamente e grava em `audit_logs`. |
| `GET` | `/api/admin/audit-logs` | `PLATFORM_SUPER_ADMIN`, `PLATFORM_SUPPORT` | Consulta trilha imutável (sanitiza segredos; filtros `tenantId`, `actorType`, `action`, `from`, `to`). |

```typescript
// GET /api/admin/establishments/processing
// Query: ?tenantId=&search=&source=UPLOAD_ZIP|UPLOAD_XML|SIEG|QIVE|FOCUS_NFE|NUVEM_FISCAL|PUBLIC_API
//        &status=QUEUED|PROCESSING|COMPLETED|PARTIAL_ERROR|FAILED&page=1&pageSize=25 (máx. 100)
export interface AdminEstablishmentProcessingItem {
  clientId: string;
  tenantId: string;
  tenantName: string;
  cnpj: string;
  razaoSocial: string;
  establishmentType: 'MATRIZ' | 'FILIAL';
  captureSource: BatchSource | null; // source do último lote; null sem lote
  xmlsProcessedMonth: number;
  lastBatchId: string | null;
  lastBatchStatus: BatchStatus | null;
  lastBatchAt: string | null;
  avgRtcLatencyMs: number | null;
  aiCreditsMonth: number;
  queueErrorsCount: number;
}

// PATCH /api/admin/tenants/:id/plan — Request
export interface AdminPatchTenantPlanRequest {
  planCode?: string;
  limits?: { maxClients?: number; maxXmlsMonth?: number; maxAiCredits?: number } | null;
  trialEndsAt?: string; // ISO-8601; TRIAL, ou reativação CANCELED→TRIAL (futuro)
  status?: 'SUSPENDED' | 'ACTIVE' | 'PAST_DUE' | 'TRIAL'; // em SUSPENDED/CANCELED, destino é calculado pela assinatura
  reason: string; // mín. 10
}
// Resposta do item inclui requiresNewCheckout (sem assinatura vigente).
// Reativação CANCELED: ACTIVE→ACTIVE, OVERDUE→PAST_DUE, demais→TRIAL; audit TENANT_REACTIVATED; sem Asaas.
// Webhook: SUBSCRIPTION_DELETED atrasado de assinatura já CANCELED / não vigente → IGNORED/SUPERSEDED.

// POST /api/admin/impersonate/:tenantId — Request
export interface StartImpersonationRequest {
  reason: string; // mínimo 10 chars (ex.: "Ticket #1042 - Erro lote NF-e matriz")
  mode?: 'READ_ONLY' | 'DIAGNOSTIC_RETRY'; // padrão: READ_ONLY
}
```

---

## 4. Superfície 3 — API REST Pública v1 (`/api/v1/*`)

- Autenticação obrigatória via header `X-API-Key: fp_live_...`.
- Suporte obrigatório a `Idempotency-Key` (TTL 24h no Redis) em rotas `POST`.
- Headers de Rate Limit em toda resposta: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

| Método | Rota | Escopo Necessário | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/v1/audits/xml` | `audits:write` | Audita 1 XML NF-e/NFC-e/NFS-e de forma síncrona no sidecar RTC e retorna achados + base legal. |
| `POST` | `/api/v1/audits/batches` | `audits:write` | Envia lote assíncrono (até 2.000 XMLs); retorna `202 Accepted` + `batchId`. |
| `GET` | `/api/v1/audits/batches/:id` | `audits:read` | Consulta status e resumo do lote. |
| `GET` | `/api/v1/clients/:cnpj/risk-summary` | `audits:read` | Resumo Pareto e R$ em risco por CNPJ e `?competence=YYYY-MM`. |
| `POST` | `/api/v1/classify/cclasstrib` | `classify:write` | Sugestão assistida de `CST`/`cClassTrib` via RAG restrito (com `disclaimer` CRC). |

### 4.1 Assinatura HMAC-SHA256 de Webhooks

Toda entrega de webhook enviada pelo worker `webhook-deliver` inclui os headers:

```text
X-FiscoPulse-Event: batch.completed
X-FiscoPulse-Delivery-Id: 8e4e6e4a-2f8b-4a7d-9b3e-1234567890ab
X-FiscoPulse-Signature: t=1797728400,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
```

**Cálculo da assinatura:**
`HMAC_SHA256(webhookSecret, "${timestamp}.${rawJsonBody}")` em hexadecimal lowercase. O receptor deve validar `|now - t| <= 300s` com `crypto.timingSafeEqual`.

**Eventos suportados na v1:** `batch.completed`, `batch.failed`, `finding.critical`, `report.ready`, `capture.synced`.

```typescript
// Payload padrão de Webhook
export interface WebhookEventPayload<T = unknown> {
  id: string;
  event: 'batch.completed' | 'batch.failed' | 'finding.critical' | 'report.ready' | 'capture.synced';
  occurredAt: string; // ISO-8601 UTC
  tenantId: string;
  data: T;
  meta: { fiscalRuleVersionId?: string; disclaimer: string };
}
```

---

## 5. Superfície 4 — Validador Público Grátis & Captura (`/api/public/*`)

| Método | Rota | Rate Limit | Descrição |
| --- | --- | --- | --- |
| `POST` | `/api/public/validator/xml` | 5 req / 15 min por IP | Recebe até **20 arquivos XML** (`multipart/form-data`, máx. 10 MB total), valida XSD + recalcula no Sidecar RTC sem salvar XML em banco permanente e retorna prévia de R$ em risco + top 3 achados com base legal. |
| `POST` | `/api/public/leads` | 10 req / hora por IP | Captura contato da Landing ou do Validador e cria registro em `crm_leads` (`stage: TESTED_VALIDATOR` ou `NEW`). |

```typescript
// POST /api/public/validator/xml — Response
export interface PublicValidatorResponse {
  filesAnalyzed: number;
  totalRiskBrl: string;
  findingsCount: number;
  previewFindings: Array<{
    ncm: string;
    code: string;
    severity: FindingSeverity;
    riskBrl: string;
    legalBasisRef: string;
    summary: string;
  }>;
  meta: FiscalDisclaimerMeta;
}
```
