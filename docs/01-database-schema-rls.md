# 01 — Modelagem de Banco de Dados (Prisma + PostgreSQL RLS)

Este documento define o schema relacional completo da **v1** do **SaaS Fiscal IBS/CBS**, pronto para ser copiado para `packages/database/prisma/schema.prisma`, acompanhado da migration SQL obrigatória de **Row-Level Security (RLS)**, índices de alta performance e do helper NestJS/Prisma para propagação segura de `app.tenant_id`.

---

## 1. Arquitetura de Tabelas e Separação de Camadas

O banco separa fisicamente duas camadas:

1. **Camada de Plataforma (sem `tenant_id` obrigatório, isolada do app do escritório):**
   - `platform_users`, `plans`, `fiscal_rule_versions`, `fiscal_catalog_tables`, `ai_classification_cache`, `crm_leads`, `crm_notes`, `support_impersonations`.
2. **Camada Operacional Multi-Tenant (`tenant_id UUID NOT NULL` + RLS forçado):**
   - `tenants`, `tenant_users`, `subscriptions`, `clients`, `client_assignments`, `client_product_catalog`, `xml_batches`, `invoices`, `invoice_items`, `fiscal_findings`, `reconciliation_runs`, `pricing_simulations`, `simples_simulations`, `reports`, `ai_usage_logs`, `integration_credentials`, `capture_jobs`, `notification_messages`, `api_keys`, `webhook_endpoints`, `webhook_deliveries`.
3. **Trilha Imutável (append-only + RLS):**
   - `audit_logs` possui `tenant_id` opcional para cobrir ações de plataforma (`tenant_id` nulo) e ações de escritório. A tabela é append-only e tem RLS: `app_user` só lê linhas do `tenant_id` corrente; linhas globais ficam restritas a `app.is_platform_admin = true`.

---

## 2. Schema Prisma Completo (`packages/database/prisma/schema.prisma`)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ============================================================================
// ENUMS
// ============================================================================

enum TenantStatus {
  TRIAL
  ACTIVE
  PAST_DUE
  SUSPENDED
  CANCELED
}

enum TenantRole {
  TENANT_OWNER
  FISCAL_ADMIN
  FISCAL_ANALYST
  VIEWER
}

enum PlatformRole {
  PLATFORM_SUPER_ADMIN
  PLATFORM_SUPPORT
  PLATFORM_SALES_CS
}

enum TaxRegime {
  SIMPLES_NACIONAL
  LUCRO_PRESUMIDO
  LUCRO_REAL
  MEI
}

enum EstablishmentType {
  MATRIZ
  FILIAL
}

enum BatchSource {
  UPLOAD_ZIP
  UPLOAD_XML
  SIEG
  QIVE
  FOCUS_NFE
  NUVEM_FISCAL
  PUBLIC_API
}

enum BatchStatus {
  QUEUED
  PROCESSING
  COMPLETED
  PARTIAL_ERROR
  FAILED
}

enum FiscalDocType {
  NFE
  NFCE
  NFSE
  CTE
}

enum FindingSeverity {
  CRITICAL
  HIGH
  MEDIUM
  LOW
  INFO
}

enum FindingStatus {
  OPEN
  IN_REVIEW
  RESOLVED
  IGNORED
  MANUAL_REVIEW
}

enum CatalogApprovalStatus {
  PENDING_AI
  AI_SUGGESTED
  APPROVED
  MANUAL_REVIEW
}

enum ReportType {
  APURACAO_ASSISTIDA_PDF
  PRECIFICACAO_2027_PDF
  PRECIFICACAO_2027_ERP_CSV
  PRECIFICACAO_2027_ERP_XLSX
  SIMPLES_VS_REGULAR_PDF
}

enum ReportDeliveryStatus {
  GENERATED
  SENT_WHATSAPP
  SENT_EMAIL
  DOWNLOADED
}

enum AiFeature {
  CLASSIFY_CCLASSTRIB
  EXPLAIN_FINDING
  REPORT_EXECUTIVE_SUMMARY
  PRICING_EXPLANATION
}

enum AiProvider {
  OPENAI
  ANTHROPIC
  XAI
}

enum IntegrationProvider {
  SIEG
  QIVE
  FOCUS_NFE
  NUVEM_FISCAL
  WHATSAPP_META
}

enum CaptureJobStatus {
  QUEUED
  RUNNING
  COMPLETED
  FAILED
}

enum NotificationChannel {
  WHATSAPP
  EMAIL
}

enum NotificationStatus {
  DRAFT
  PENDING_CONFIRMATION
  QUEUED
  SENT
  DELIVERED
  READ
  FAILED
}

enum WebhookDeliveryStatus {
  PENDING
  DELIVERED
  RETRYING
  DEAD_LETTER
}

enum LeadStage {
  NEW
  TESTED_VALIDATOR
  IN_TRIAL
  PROPOSAL
  ACTIVE
  LOST
}

enum ImpersonationMode {
  READ_ONLY
  DIAGNOSTIC_RETRY
}

enum AuditActorType {
  TENANT_USER
  PLATFORM_USER
  API_KEY
  SYSTEM
}

// ============================================================================
// CAMADA DE PLATAFORMA (SEM RLS DE TENANT)
// ============================================================================

model PlatformUser {
  id                String    @id @default(uuid()) @db.Uuid
  email             String    @unique
  name              String
  passwordHash      String    @map("password_hash")
  role              PlatformRole
  totpSecretEnc     String?   @map("totp_secret_enc")
  totpEnabled       Boolean   @default(false) @map("totp_enabled")
  active            Boolean   @default(true)
  refreshTokenHash  String?   @map("refresh_token_hash")
  lastLoginAt       DateTime? @map("last_login_at")
  createdAt         DateTime  @default(now()) @map("created_at")
  updatedAt         DateTime  @updatedAt @map("updated_at")

  ownedLeads        CrmLead[]              @relation("LeadOwner")
  crmNotes          CrmNote[]
  impersonations    SupportImpersonation[]

  @@map("platform_users")
}

model Plan {
  id            String   @id @default(uuid()) @db.Uuid
  code          String   @unique // starter, pro, scale, enterprise
  name          String
  priceCents    Int      @map("price_cents")
  maxClients    Int      @map("max_clients")
  maxXmlsMonth  Int      @map("max_xmls_month")
  maxAiCredits  Int      @map("max_ai_credits")
  featuresJson  Json     @default("{}") @map("features_json")
  active        Boolean  @default(true)
  createdAt     DateTime @default(now()) @map("created_at")
  updatedAt     DateTime @updatedAt @map("updated_at")

  tenants       Tenant[]
  subscriptions Subscription[]

  @@map("plans")
}

model FiscalRuleVersion {
  id                  String   @id @default(uuid()) @db.Uuid
  rtcRegularVersion   String   @map("rtc_regular_version")
  rtcSimplesVersion   String   @map("rtc_simples_version")
  cclasstribDate      DateTime @map("cclasstrib_date") @db.Date
  siscomexNcmDate     DateTime @map("siscomex_ncm_date") @db.Date
  checksumSha256      String   @map("checksum_sha256")
  isActive            Boolean  @default(false) @map("is_active")
  notes               String?
  deployedAt          DateTime @default(now()) @map("deployed_at")

  catalogEntries      FiscalCatalogTable[]
  findings            FiscalFinding[]
  pricingSimulations  PricingSimulation[]
  simplesSimulations  SimplesSimulation[]
  reports             Report[]
  aiCacheEntries      AiClassificationCache[]

  @@index([isActive, deployedAt(sort: Desc)])
  @@map("fiscal_rule_versions")
}

model FiscalCatalogTable {
  id                  String   @id @default(uuid()) @db.Uuid
  fiscalRuleVersionId String   @map("fiscal_rule_version_id") @db.Uuid
  tableKind           String   @map("table_kind") // NCM | CST | CCLASSTRIB | LEGAL_BASIS
  code                String
  parentCode          String?  @map("parent_code") // Ex.: NCM ou CST vinculado
  description         String
  legalBasisRef       String?  @map("legal_basis_ref") // Ex.: LC 214/2025, Art. 125
  legalBasisText      String?  @map("legal_basis_text")
  effectiveFrom       DateTime @map("effective_from") @db.Date
  effectiveTo         DateTime? @map("effective_to") @db.Date
  isManualOverride    Boolean  @default(false) @map("is_manual_override")
  metadataJson        Json     @default("{}") @map("metadata_json")

  ruleVersion         FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id], onDelete: Cascade)

  @@unique([fiscalRuleVersionId, tableKind, code])
  @@index([fiscalRuleVersionId, tableKind, parentCode])
  @@map("fiscal_catalog_tables")
}

model AiClassificationCache {
  id                   String     @id @default(uuid()) @db.Uuid
  cacheHash            String     @unique @map("cache_hash")
  ncm                  String     @db.VarChar(8)
  normalizedDescription String    @map("normalized_description")
  cfop                 String     @db.VarChar(4)
  fiscalRuleVersionId  String     @map("fiscal_rule_version_id") @db.Uuid
  responseJson         Json       @map("response_json")
  provider             AiProvider
  model                String
  hits                 Int        @default(1)
  createdAt            DateTime   @default(now()) @map("created_at")
  lastHitAt            DateTime   @default(now()) @map("last_hit_at")

  ruleVersion          FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id], onDelete: Cascade)

  @@index([ncm, cfop, fiscalRuleVersionId])
  @@map("ai_classification_cache")
}

model CrmLead {
  id            String    @id @default(uuid()) @db.Uuid
  officeName    String    @map("office_name")
  contactName   String    @map("contact_name")
  email         String
  whatsapp      String?
  cnpj          String?   @db.VarChar(14)
  source        String    // landing_form | free_validator | outbound | referral
  stage         LeadStage @default(NEW)
  estimatedCnpjs Int?     @map("estimated_cnpjs")
  validatorRiskBrl Decimal? @map("validator_risk_brl") @db.Decimal(14, 2)
  ownerId       String?   @map("owner_id") @db.Uuid
  convertedTenantId String? @map("converted_tenant_id") @db.Uuid
  createdAt     DateTime  @default(now()) @map("created_at")
  updatedAt     DateTime  @updatedAt @map("updated_at")

  owner         PlatformUser? @relation("LeadOwner", fields: [ownerId], references: [id], onDelete: SetNull)
  notes         CrmNote[]

  @@index([stage, createdAt(sort: Desc)])
  @@index([email])
  @@map("crm_leads")
}

model CrmNote {
  id             String   @id @default(uuid()) @db.Uuid
  leadId         String   @map("lead_id") @db.Uuid
  platformUserId String   @map("platform_user_id") @db.Uuid
  content        String
  createdAt      DateTime @default(now()) @map("created_at")

  lead           CrmLead      @relation(fields: [leadId], references: [id], onDelete: Cascade)
  author         PlatformUser @relation(fields: [platformUserId], references: [id], onDelete: Cascade)

  @@index([leadId, createdAt(sort: Desc)])
  @@map("crm_notes")
}

model SupportImpersonation {
  id             String            @id @default(uuid()) @db.Uuid
  platformUserId String            @map("platform_user_id") @db.Uuid
  tenantId       String            @map("tenant_id") @db.Uuid
  reason         String
  mode           ImpersonationMode @default(READ_ONLY)
  startedAt      DateTime          @default(now()) @map("started_at")
  expiresAt      DateTime          @map("expires_at")
  endedAt        DateTime?         @map("ended_at")
  ipAddress      String?           @map("ip_address")

  platformUser   PlatformUser @relation(fields: [platformUserId], references: [id], onDelete: Cascade)
  tenant         Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, startedAt(sort: Desc)])
  @@index([platformUserId, expiresAt])
  @@map("support_impersonations")
}

// ============================================================================
// CAMADA OPERACIONAL MULTI-TENANT (COM POSTGRESQL RLS)
// ============================================================================

model Tenant {
  id                 String       @id @default(uuid()) @db.Uuid
  cnpj               String       @unique @db.VarChar(14)
  name               String
  slug               String       @unique
  planId             String       @map("plan_id") @db.Uuid
  status             TenantStatus @default(TRIAL)
  logoUrl            String?      @map("logo_url")
  primaryColorHex    String?      @default("#10B981") @map("primary_color_hex")
  openQueueEnabled   Boolean      @default(false) @map("open_queue_enabled")
  settingsJson       Json         @default("{}") @map("settings_json")
  trialEndsAt        DateTime?    @map("trial_ends_at")
  createdAt          DateTime     @default(now()) @map("created_at")
  updatedAt          DateTime     @updatedAt @map("updated_at")

  plan               Plan                   @relation(fields: [planId], references: [id])
  users              TenantUser[]
  subscriptions      Subscription[]
  clients            Client[]
  assignments        ClientAssignment[]
  productCatalog     ClientProductCatalog[]
  xmlBatches         XmlBatch[]
  invoices           Invoice[]
  invoiceItems       InvoiceItem[]
  findings           FiscalFinding[]
  reconciliations    ReconciliationRun[]
  pricingSimulations PricingSimulation[]
  simplesSimulations SimplesSimulation[]
  reports            Report[]
  aiUsageLogs        AiUsageLog[]
  integrations       IntegrationCredential[]
  captureJobs        CaptureJob[]
  notifications      NotificationMessage[]
  apiKeys            ApiKey[]
  webhookEndpoints   WebhookEndpoint[]
  webhookDeliveries  WebhookDelivery[]
  impersonations     SupportImpersonation[]

  @@index([status])
  @@map("tenants")
}

model TenantUser {
  id               String     @id @default(uuid()) @db.Uuid
  tenantId         String     @map("tenant_id") @db.Uuid
  email            String
  name             String
  crcNumber        String?    @map("crc_number")
  passwordHash     String?    @map("password_hash")
  role             TenantRole
  totpSecretEnc    String?    @map("totp_secret_enc")
  totpEnabled      Boolean    @default(false) @map("totp_enabled")
  emailVerifiedAt  DateTime?  @map("email_verified_at")
  inviteTokenHash  String?    @map("invite_token_hash")
  inviteExpiresAt  DateTime?  @map("invite_expires_at")
  refreshTokenHash String?    @map("refresh_token_hash")
  active           Boolean    @default(true)
  lastLoginAt      DateTime?  @map("last_login_at")
  createdAt        DateTime   @default(now()) @map("created_at")
  updatedAt        DateTime   @updatedAt @map("updated_at")

  tenant              Tenant                @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  assignedClients     ClientAssignment[]    @relation("AnalystAssignments")
  createdAssignments  ClientAssignment[]    @relation("AssignedByUser")
  aiUsageLogs         AiUsageLog[]
  generatedReports    Report[]
  confirmedMessages   NotificationMessage[]

  @@unique([tenantId, email])
  @@index([email])
  @@map("tenant_users")
}

model Subscription {
  id                String   @id @default(uuid()) @db.Uuid
  tenantId          String   @map("tenant_id") @db.Uuid
  planId            String   @map("plan_id") @db.Uuid
  asaasCustomerId   String?  @map("asaas_customer_id")
  asaasSubId        String?  @unique @map("asaas_sub_id")
  status            String   // ACTIVE | OVERDUE | TRIAL | CANCELED
  currentPeriodEnd  DateTime? @map("current_period_end")
  overrideLimitsJson Json?   @map("override_limits_json")
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  tenant            Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  plan              Plan     @relation(fields: [planId], references: [id])

  @@index([tenantId, status])
  @@map("subscriptions")
}

model Client {
  id                String            @id @default(uuid()) @db.Uuid
  tenantId          String            @map("tenant_id") @db.Uuid
  cnpj              String            @db.VarChar(14)
  razaoSocial       String            @map("razao_social")
  nomeFantasia      String?           @map("nome_fantasia")
  establishmentType EstablishmentType @default(MATRIZ) @map("establishment_type")
  taxRegime         TaxRegime         @map("tax_regime")
  cnaePrincipal     String?           @map("cnae_principal") @db.VarChar(10)
  uf                String?           @db.VarChar(2)
  contactName       String?           @map("contact_name")
  contactEmail      String?           @map("contact_email")
  contactWhatsapp   String?           @map("contact_whatsapp")
  whatsappOptInAt   DateTime?         @map("whatsapp_opt_in_at")
  active            Boolean           @default(true)
  createdAt         DateTime          @default(now()) @map("created_at")
  updatedAt         DateTime          @updatedAt @map("updated_at")

  tenant             Tenant                 @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  assignments        ClientAssignment[]
  catalog            ClientProductCatalog[]
  xmlBatches         XmlBatch[]
  invoices           Invoice[]
  findings           FiscalFinding[]
  reconciliations    ReconciliationRun[]
  pricingSimulations PricingSimulation[]
  simplesSimulations SimplesSimulation[]
  reports            Report[]
  integrations       IntegrationCredential[]
  captureJobs        CaptureJob[]
  notifications      NotificationMessage[]
  aiUsageLogs        AiUsageLog[]

  @@unique([tenantId, cnpj])
  @@index([tenantId, taxRegime])
  @@index([cnpj])
  @@map("clients")
}

model ClientAssignment {
  id         String   @id @default(uuid()) @db.Uuid
  tenantId   String   @map("tenant_id") @db.Uuid
  clientId   String   @map("client_id") @db.Uuid
  userId     String   @map("user_id") @db.Uuid
  assignedBy String   @map("assigned_by") @db.Uuid
  createdAt  DateTime @default(now()) @map("created_at")

  tenant     Tenant     @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client     Client     @relation(fields: [clientId], references: [id], onDelete: Cascade)
  analyst    TenantUser @relation("AnalystAssignments", fields: [userId], references: [id], onDelete: Cascade)
  assigner   TenantUser @relation("AssignedByUser", fields: [assignedBy], references: [id], onDelete: Restrict)

  @@unique([tenantId, clientId, userId])
  @@index([tenantId, userId])
  @@map("client_assignments")
}

model ClientProductCatalog {
  id                    String                @id @default(uuid()) @db.Uuid
  tenantId              String                @map("tenant_id") @db.Uuid
  clientId              String                @map("client_id") @db.Uuid
  productCode           String?               @map("product_code")
  ncm                   String                @db.VarChar(8)
  cfopDefault           String?               @map("cfop_default") @db.VarChar(4)
  normalizedDescription String                @map("normalized_description")
  sampleDescription     String                @map("sample_description")
  suggestedCst          String?               @map("suggested_cst") @db.VarChar(6)
  suggestedCclasstrib   String?               @map("suggested_cclasstrib") @db.VarChar(12)
  aiConfidence          Int?                  @map("ai_confidence")
  aiExplanation         String?               @map("ai_explanation")
  legalBasisRef         String?               @map("legal_basis_ref")
  approvedCst           String?               @map("approved_cst") @db.VarChar(6)
  approvedCclasstrib    String?               @map("approved_cclasstrib") @db.VarChar(12)
  approvedBy            String?               @map("approved_by") @db.Uuid
  approvedAt            DateTime?             @map("approved_at")
  status                CatalogApprovalStatus @default(PENDING_AI)
  fiscalRuleVersionId   String?               @map("fiscal_rule_version_id") @db.Uuid
  occurrencesCount      Int                   @default(1) @map("occurrences_count")
  totalVolumeBrl        Decimal               @default(0) @map("total_volume_brl") @db.Decimal(14, 2)
  updatedAt             DateTime              @updatedAt @map("updated_at")
  createdAt             DateTime              @default(now()) @map("created_at")

  tenant                Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client                Client @relation(fields: [clientId], references: [id], onDelete: Cascade)

  @@unique([tenantId, clientId, ncm, normalizedDescription])
  @@index([tenantId, ncm])
  @@index([tenantId, clientId, status])
  @@map("client_product_catalog")
}

model XmlBatch {
  id                  String      @id @default(uuid()) @db.Uuid
  tenantId            String      @map("tenant_id") @db.Uuid
  clientId            String?     @map("client_id") @db.Uuid
  source              BatchSource
  status              BatchStatus @default(QUEUED)
  competence          String      @db.VarChar(7) // YYYY-MM
  totalFiles          Int         @default(0) @map("total_files")
  processedFiles      Int         @default(0) @map("processed_files")
  failedFiles         Int         @default(0) @map("failed_files")
  avgRtcLatencyMs     Int?        @map("avg_rtc_latency_ms")
  r2ArchiveKey        String?     @map("r2_archive_key")
  errorSummary        String?     @map("error_summary")
  uploadedBy          String?     @map("uploaded_by") @db.Uuid
  startedAt           DateTime?   @map("started_at")
  finishedAt          DateTime?   @map("finished_at")
  createdAt           DateTime    @default(now()) @map("created_at")

  tenant              Tenant    @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client              Client?   @relation(fields: [clientId], references: [id], onDelete: SetNull)
  invoices            Invoice[]

  @@index([tenantId, clientId, createdAt(sort: Desc)])
  @@index([status, createdAt(sort: Desc)])
  @@map("xml_batches")
}

// Corresponde à tabela fiscal_documents da especificação v1
model Invoice {
  id             String        @id @default(uuid()) @db.Uuid
  tenantId       String        @map("tenant_id") @db.Uuid
  clientId       String        @map("client_id") @db.Uuid
  batchId        String?       @map("batch_id") @db.Uuid
  accessKey44    String        @map("access_key_44") @db.VarChar(44)
  docType        FiscalDocType @map("doc_type")
  direction      String        @db.VarChar(10) // INBOUND | OUTBOUND
  competence     String        @db.VarChar(7)  // YYYY-MM
  issuedAt       DateTime      @map("issued_at")
  issuerCnpj     String        @map("issuer_cnpj") @db.VarChar(14)
  recipientCnpj  String?       @map("recipient_cnpj") @db.VarChar(14)
  totalAmountBrl Decimal       @map("total_amount_brl") @db.Decimal(14, 2)
  declaredCbsBrl Decimal       @default(0) @map("declared_cbs_brl") @db.Decimal(14, 2)
  declaredIbsBrl Decimal       @default(0) @map("declared_ibs_brl") @db.Decimal(14, 2)
  calcCbsBrl     Decimal?      @map("calc_cbs_brl") @db.Decimal(14, 2)
  calcIbsBrl     Decimal?      @map("calc_ibs_brl") @db.Decimal(14, 2)
  r2XmlKey       String        @map("r2_xml_key")
  xsdValid       Boolean       @default(true) @map("xsd_valid")
  rtcLatencyMs   Int?          @map("rtc_latency_ms")
  createdAt      DateTime      @default(now()) @map("created_at")

  tenant         Tenant        @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client         Client        @relation(fields: [clientId], references: [id], onDelete: Cascade)
  batch          XmlBatch?     @relation(fields: [batchId], references: [id], onDelete: SetNull)
  items          InvoiceItem[]
  findings       FiscalFinding[]

  @@unique([tenantId, accessKey44])
  @@index([tenantId, clientId, competence])
  @@index([tenantId, batchId])
  @@map("invoices")
}

model InvoiceItem {
  id                  String  @id @default(uuid()) @db.Uuid
  tenantId            String  @map("tenant_id") @db.Uuid
  invoiceId           String  @map("invoice_id") @db.Uuid
  itemNumber          Int     @map("item_number")
  productCode         String? @map("product_code")
  xProd               String  @map("x_prod")
  ncm                 String  @db.VarChar(8)
  cfop                String  @db.VarChar(4)
  quantity            Decimal @db.Decimal(14, 4)
  unitValueBrl        Decimal @map("unit_value_brl") @db.Decimal(14, 4)
  totalValueBrl       Decimal @map("total_value_brl") @db.Decimal(14, 2)
  declaredCst         String? @map("declared_cst") @db.VarChar(6)
  declaredCclasstrib  String? @map("declared_cclasstrib") @db.VarChar(12)
  declaredCbsBrl      Decimal @default(0) @map("declared_cbs_brl") @db.Decimal(14, 2)
  declaredIbsBrl      Decimal @default(0) @map("declared_ibs_brl") @db.Decimal(14, 2)
  calcCbsBrl          Decimal? @map("calc_cbs_brl") @db.Decimal(14, 2)
  calcIbsBrl          Decimal? @map("calc_ibs_brl") @db.Decimal(14, 2)

  tenant              Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  invoice             Invoice @relation(fields: [invoiceId], references: [id], onDelete: Cascade)

  @@index([tenantId, invoiceId])
  @@index([tenantId, ncm])
  @@map("invoice_items")
}

// Corresponde à tabela audit_findings da especificação v1
model FiscalFinding {
  id                  String          @id @default(uuid()) @db.Uuid
  tenantId            String          @map("tenant_id") @db.Uuid
  clientId            String          @map("client_id") @db.Uuid
  invoiceId           String          @map("invoice_id") @db.Uuid
  invoiceItemId       String?         @map("invoice_item_id") @db.Uuid
  competence          String          @db.VarChar(7) // YYYY-MM
  fiscalRuleVersionId String          @map("fiscal_rule_version_id") @db.Uuid
  code                String          // Ex.: CBS_RATE_DIVERGENCE, INVALID_CCLASSTRIB, XSD_ERROR
  severity            FindingSeverity
  riskBrl             Decimal         @map("risk_brl") @db.Decimal(14, 2)
  title               String
  detailsJson         Json            @default("{}") @map("details_json")
  legalBasisRef       String          @map("legal_basis_ref")
  legalBasisText      String?         @map("legal_basis_text")
  aiExplanationJson   Json?           @map("ai_explanation_json")
  status              FindingStatus   @default(OPEN)
  resolvedBy          String?         @map("resolved_by") @db.Uuid
  resolvedAt          DateTime?       @map("resolved_at")
  createdAt           DateTime        @default(now()) @map("created_at")

  tenant              Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client              Client            @relation(fields: [clientId], references: [id], onDelete: Cascade)
  invoice             Invoice           @relation(fields: [invoiceId], references: [id], onDelete: Cascade)
  ruleVersion         FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id])

  @@index([tenantId, clientId, competence, riskBrl(sort: Desc)])
  @@index([tenantId, status, severity])
  @@map("fiscal_findings")
}

model ReconciliationRun {
  id                  String   @id @default(uuid()) @db.Uuid
  tenantId            String   @map("tenant_id") @db.Uuid
  clientId            String   @map("client_id") @db.Uuid
  competence          String   @db.VarChar(7)
  r2SourceJsonKey     String   @map("r2_source_json_key")
  matchedCount        Int      @default(0) @map("matched_count")
  divergentCount      Int      @default(0) @map("divergent_count")
  missingInSystemCount Int     @default(0) @map("missing_in_system_count")
  totalRiskBrl        Decimal  @default(0) @map("total_risk_brl") @db.Decimal(14, 2)
  summaryJson         Json     @default("{}") @map("summary_json")
  createdBy           String   @map("created_by") @db.Uuid
  createdAt           DateTime @default(now()) @map("created_at")

  tenant              Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client              Client @relation(fields: [clientId], references: [id], onDelete: Cascade)

  @@index([tenantId, clientId, competence])
  @@map("reconciliation_runs")
}

model PricingSimulation {
  id                  String   @id @default(uuid()) @db.Uuid
  tenantId            String   @map("tenant_id") @db.Uuid
  clientId            String   @map("client_id") @db.Uuid
  competence          String   @db.VarChar(7)
  title               String
  inputsJson          Json     @map("inputs_json")       // Itens, preços atuais, custos compra, alíquotas atuais
  fixedCostsJson      Json     @map("fixed_costs_json")  // Despesas fixas editáveis (%) ou (R$)
  resultJson          Json     @map("result_json")       // Novo preço, variação %, margem preservada R$
  aiExplanation       String?  @map("ai_explanation")
  fiscalRuleVersionId String   @map("fiscal_rule_version_id") @db.Uuid
  createdBy           String   @map("created_by") @db.Uuid
  createdAt           DateTime @default(now()) @map("created_at")

  tenant              Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client              Client            @relation(fields: [clientId], references: [id], onDelete: Cascade)
  ruleVersion         FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id])

  @@index([tenantId, clientId, createdAt(sort: Desc)])
  @@map("pricing_simulations")
}

model SimplesSimulation {
  id                    String   @id @default(uuid()) @db.Uuid
  tenantId              String   @map("tenant_id") @db.Uuid
  clientId              String   @map("client_id") @db.Uuid
  referenceYear         Int      @map("reference_year") // Ex.: 2027
  premisesJson          Json     @map("premises_json")  // Faturamento, compras, % clientes PJ que tomam crédito, alíquota efetiva
  simplesResultJson     Json     @map("simples_result_json")
  regularResultJson     Json     @map("regular_result_json")
  recommendationSummary String?  @map("recommendation_summary")
  fiscalRuleVersionId   String   @map("fiscal_rule_version_id") @db.Uuid
  simplesEngineVersion  String   @map("simples_engine_version")
  regularEngineVersion  String   @map("regular_engine_version")
  createdBy             String   @map("created_by") @db.Uuid
  createdAt             DateTime @default(now()) @map("created_at")

  tenant                Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client                Client            @relation(fields: [clientId], references: [id], onDelete: Cascade)
  ruleVersion           FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id])

  @@index([tenantId, clientId, referenceYear])
  @@map("simples_simulations")
}

model Report {
  id                  String               @id @default(uuid()) @db.Uuid
  tenantId            String               @map("tenant_id") @db.Uuid
  clientId            String               @map("client_id") @db.Uuid
  competence          String               @db.VarChar(7)
  type                ReportType
  title               String
  r2FileKey           String               @map("r2_file_key")
  aiSummaryText       String?              @map("ai_summary_text")
  fiscalRuleVersionId String               @map("fiscal_rule_version_id") @db.Uuid
  generatedBy         String               @map("generated_by") @db.Uuid
  deliveryStatus      ReportDeliveryStatus @default(GENERATED) @map("delivery_status")
  version             Int                  @default(1)
  metadataJson        Json                 @default("{}") @map("metadata_json")
  createdAt           DateTime             @default(now()) @map("created_at")

  tenant              Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client              Client            @relation(fields: [clientId], references: [id], onDelete: Cascade)
  generator           TenantUser        @relation(fields: [generatedBy], references: [id])
  ruleVersion         FiscalRuleVersion @relation(fields: [fiscalRuleVersionId], references: [id])

  @@index([tenantId, clientId, competence, type])
  @@map("reports")
}

model AiUsageLog {
  id         String     @id @default(uuid()) @db.Uuid
  tenantId   String     @map("tenant_id") @db.Uuid
  clientId   String?    @map("client_id") @db.Uuid
  userId     String?    @map("user_id") @db.Uuid
  feature    AiFeature
  provider   AiProvider
  model      String
  tokensIn   Int        @default(0) @map("tokens_in")
  tokensOut  Int        @default(0) @map("tokens_out")
  credits    Int        @default(1)
  cacheHit   Boolean    @default(false) @map("cache_hit")
  latencyMs  Int        @default(0) @map("latency_ms")
  createdAt  DateTime   @default(now()) @map("created_at")

  tenant     Tenant      @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client     Client?     @relation(fields: [clientId], references: [id], onDelete: SetNull)
  user       TenantUser? @relation(fields: [userId], references: [id], onDelete: SetNull)

  @@index([tenantId, createdAt(sort: Desc)])
  @@index([tenantId, clientId, createdAt(sort: Desc)])
  @@map("ai_usage_logs")
}

model IntegrationCredential {
  id             String              @id @default(uuid()) @db.Uuid
  tenantId       String              @map("tenant_id") @db.Uuid
  clientId       String?             @map("client_id") @db.Uuid // null quando credencial é no nível do escritório
  provider       IntegrationProvider
  label          String
  credentialsEnc String              @map("credentials_enc") // AES-256-GCM: iv:authTag:ciphertext (base64)
  lastNsu        String?             @map("last_nsu")
  active         Boolean             @default(true)
  lastSyncedAt   DateTime?           @map("last_synced_at")
  lastError      String?             @map("last_error")
  createdAt      DateTime            @default(now()) @map("created_at")
  updatedAt      DateTime            @updatedAt @map("updated_at")

  tenant         Tenant       @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client         Client?      @relation(fields: [clientId], references: [id], onDelete: Cascade)
  captureJobs    CaptureJob[]

  @@index([tenantId, provider, active])
  @@map("integration_credentials")
}

model CaptureJob {
  id            String           @id @default(uuid()) @db.Uuid
  tenantId      String           @map("tenant_id") @db.Uuid
  clientId      String?          @map("client_id") @db.Uuid
  credentialId  String           @map("credential_id") @db.Uuid
  status        CaptureJobStatus @default(QUEUED)
  cursorBefore  String?          @map("cursor_before")
  cursorAfter   String?          @map("cursor_after")
  docsFound     Int              @default(0) @map("docs_found")
  docsImported  Int              @default(0) @map("docs_imported")
  errorMessage  String?          @map("error_message")
  startedAt     DateTime?        @map("started_at")
  finishedAt    DateTime?        @map("finished_at")
  createdAt     DateTime         @default(now()) @map("created_at")

  tenant        Tenant                @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client        Client?               @relation(fields: [clientId], references: [id], onDelete: SetNull)
  credential    IntegrationCredential @relation(fields: [credentialId], references: [id], onDelete: Cascade)

  @@index([tenantId, clientId, createdAt(sort: Desc)])
  @@index([status, createdAt(sort: Desc)])
  @@map("capture_jobs")
}

model NotificationMessage {
  id                String              @id @default(uuid()) @db.Uuid
  tenantId          String              @map("tenant_id") @db.Uuid
  clientId          String              @map("client_id") @db.Uuid
  channel           NotificationChannel
  templateName      String              @map("template_name")
  recipient         String
  bodyPreview       String              @map("body_preview")
  variablesJson     Json                @default("{}") @map("variables_json")
  status            NotificationStatus  @default(PENDING_CONFIRMATION)
  providerMessageId String?             @map("provider_message_id")
  confirmedBy       String?             @map("confirmed_by") @db.Uuid
  confirmedAt       DateTime?           @map("confirmed_at")
  sentAt            DateTime?           @map("sent_at")
  errorMessage      String?             @map("error_message")
  createdAt         DateTime            @default(now()) @map("created_at")

  tenant            Tenant      @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  client            Client      @relation(fields: [clientId], references: [id], onDelete: Cascade)
  confirmer         TenantUser? @relation(fields: [confirmedBy], references: [id], onDelete: SetNull)

  @@index([tenantId, clientId, createdAt(sort: Desc)])
  @@map("notification_messages")
}

model ApiKey {
  id             String    @id @default(uuid()) @db.Uuid
  tenantId       String    @map("tenant_id") @db.Uuid
  name           String
  keyPrefix      String    @map("key_prefix") @db.VarChar(16) // Ex.: fp_live_a1b2c3
  keyHash        String    @unique @map("key_hash")
  scopes         String[]  // ["audits:write", "audits:read", "classify:write"]
  rateLimitRpm   Int       @default(120) @map("rate_limit_rpm")
  lastUsedAt     DateTime? @map("last_used_at")
  revokedAt      DateTime? @map("revoked_at")
  createdBy      String    @map("created_by") @db.Uuid
  createdAt      DateTime  @default(now()) @map("created_at")

  tenant         Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

  @@index([tenantId, revokedAt])
  @@map("api_keys")
}

model WebhookEndpoint {
  id           String    @id @default(uuid()) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  url          String
  secretEnc    String    @map("secret_enc") // AES-256-GCM
  events       String[]  // ["batch.completed", "finding.critical", "report.ready"]
  active       Boolean   @default(true)
  createdAt    DateTime  @default(now()) @map("created_at")
  updatedAt    DateTime  @updatedAt @map("updated_at")

  tenant       Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  deliveries   WebhookDelivery[]

  @@index([tenantId, active])
  @@map("webhook_endpoints")
}

model WebhookDelivery {
  id            String                @id @default(uuid()) @db.Uuid
  tenantId      String                @map("tenant_id") @db.Uuid
  endpointId    String                @map("endpoint_id") @db.Uuid
  eventName     String                @map("event_name")
  payloadJson   Json                  @map("payload_json")
  status        WebhookDeliveryStatus @default(PENDING)
  attempts      Int                   @default(0)
  httpStatus    Int?                  @map("http_status")
  responseBody  String?               @map("response_body")
  nextRetryAt   DateTime?             @map("next_retry_at")
  deliveredAt   DateTime?             @map("delivered_at")
  createdAt     DateTime              @default(now()) @map("created_at")

  tenant        Tenant          @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  endpoint      WebhookEndpoint @relation(fields: [endpointId], references: [id], onDelete: Cascade)

  @@index([tenantId, endpointId, createdAt(sort: Desc)])
  @@index([status, nextRetryAt])
  @@map("webhook_deliveries")
}

// ============================================================================
// TRILHA IMUTÁVEL DE AUDITORIA (APPEND-ONLY)
// ============================================================================

model AuditLog {
  id          String         @id @default(uuid()) @db.Uuid
  actorType   AuditActorType @map("actor_type")
  actorId     String         @map("actor_id")
  tenantId    String?        @map("tenant_id") @db.Uuid
  action      String         // Ex.: CCLASSTRIB_APPROVED, IMPERSONATION_STARTED, BATCH_REPROCESSED
  targetType  String?        @map("target_type")
  targetId    String?        @map("target_id")
  payloadJson Json           @default("{}") @map("payload_json")
  ipAddress   String?        @map("ip_address")
  userAgent   String?        @map("user_agent")
  createdAt   DateTime       @default(now()) @map("created_at")

  @@index([tenantId, createdAt(sort: Desc)])
  @@index([action, createdAt(sort: Desc)])
  @@index([actorType, actorId])
  @@map("audit_logs")
}
```

---

## 3. Migration SQL de PostgreSQL RLS (Obrigatória)

Salve como `packages/database/prisma/migrations/20260101000001_enable_rls/migration.sql`.

> **Atenção crítica:** O usuário `DATABASE_URL` (`app_user`) **NÃO** pode ser `SUPERUSER` nem possuir atributo `BYPASSRLS`. Apenas `DATABASE_MIGRATION_URL` (`postgres`) aplica migrations.

```sql
-- 1. Criar role de aplicação sem BYPASSRLS (idempotente)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;

-- 2. Garantir que audit_logs seja estritamente append-only para app_user
REVOKE UPDATE, DELETE ON TABLE audit_logs FROM app_user;

-- 3. Ativar e FORÇAR RLS em todas as tabelas com tenant_id
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'tenant_users',
    'subscriptions',
    'clients',
    'client_assignments',
    'client_product_catalog',
    'xml_batches',
    'invoices',
    'invoice_items',
    'fiscal_findings',
    'reconciliation_runs',
    'pricing_simulations',
    'simples_simulations',
    'reports',
    'ai_usage_logs',
    'integration_credentials',
    'capture_jobs',
    'notification_messages',
    'api_keys',
    'webhook_endpoints',
    'webhook_deliveries'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I
       FOR ALL
       USING (
         current_setting(''app.is_platform_admin'', true) = ''true''
         OR tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid
       )
       WITH CHECK (
         current_setting(''app.is_platform_admin'', true) = ''true''
         OR tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid
       );',
      tbl
    );
  END LOOP;
END $$;

-- 4. RLS na tabela tenants (usa id ao invés de tenant_id)
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self_policy ON tenants;
CREATE POLICY tenant_self_policy ON tenants
  FOR ALL
  USING (
    current_setting('app.is_platform_admin', true) = 'true'
    OR id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.is_platform_admin', true) = 'true'
    OR id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- 5. RLS em audit_logs: tenant_id é opcional; logs globais só para platform admin
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select_policy ON audit_logs;
CREATE POLICY audit_logs_select_policy ON audit_logs
  FOR SELECT
  USING (
    current_setting('app.is_platform_admin', true) = 'true'
    OR (
      tenant_id IS NOT NULL
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS audit_logs_insert_policy ON audit_logs;
CREATE POLICY audit_logs_insert_policy ON audit_logs
  FOR INSERT
  WITH CHECK (
    current_setting('app.is_platform_admin', true) = 'true'
    OR (
      tenant_id IS NOT NULL
      AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

-- Sem políticas de UPDATE/DELETE: com RLS ativo, essas operações ficam negadas
-- mesmo que algum GRANT residual exista. app_user já teve UPDATE/DELETE revogados.

-- 6. Lookups de autenticação anteriores ao contexto de tenant
-- FORCE ROW LEVEL SECURITY vale também para o owner da tabela. Por isso as
-- funções abaixo devem pertencer ao role de migration (superuser), que ignora RLS.
-- app_user recebe só EXECUTE; a função devolve o mínimo necessário e nunca lista
-- hashes para o cliente HTTP.

CREATE OR REPLACE FUNCTION public.auth_lookup_tenant_login(p_email text, p_tenant_slug text DEFAULT NULL)
RETURNS TABLE (
  user_id uuid,
  tenant_id uuid,
  tenant_slug text,
  tenant_name text,
  tenant_status text,
  password_hash text,
  totp_enabled boolean,
  user_active boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id,
    u.tenant_id,
    t.slug,
    t.name,
    t.status::text,
    u.password_hash,
    u.totp_enabled,
    u.active
  FROM tenant_users u
  JOIN tenants t ON t.id = u.tenant_id
  WHERE lower(u.email) = lower(p_email)
    AND (p_tenant_slug IS NULL OR t.slug = p_tenant_slug);
$$;

CREATE OR REPLACE FUNCTION public.auth_lookup_refresh_token(p_refresh_token_hash text)
RETURNS TABLE (
  user_id uuid,
  tenant_id uuid,
  user_active boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id, u.tenant_id, u.active
  FROM tenant_users u
  WHERE u.refresh_token_hash = p_refresh_token_hash;
$$;

CREATE OR REPLACE FUNCTION public.auth_lookup_invite(p_invite_token_hash text)
RETURNS TABLE (
  user_id uuid,
  tenant_id uuid,
  invite_expires_at timestamp,
  user_active boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id, u.tenant_id, u.invite_expires_at, u.active
  FROM tenant_users u
  WHERE u.invite_token_hash = p_invite_token_hash;
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_tenant_login(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_lookup_refresh_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_lookup_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_tenant_login(text, text) TO app_user;
GRANT EXECUTE ON FUNCTION public.auth_lookup_refresh_token(text) TO app_user;
GRANT EXECUTE ON FUNCTION public.auth_lookup_invite(text) TO app_user;

-- 7. Índices compostos adicionais de alta performance para Backoffice (RF-24) e Pareto (RF-11)
CREATE INDEX IF NOT EXISTS idx_invoices_backoffice_month
  ON invoices (tenant_id, client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_findings_pareto_open
  ON fiscal_findings (tenant_id, client_id, competence, risk_brl DESC)
  WHERE status IN ('OPEN', 'IN_REVIEW', 'MANUAL_REVIEW');

CREATE INDEX IF NOT EXISTS idx_batches_establishment_latest
  ON xml_batches (client_id, created_at DESC)
  WHERE client_id IS NOT NULL;
```

---

## 4. Helper Prisma no NestJS para Contexto RLS Seguro

Coloque este helper em `packages/database/src/rls-client.ts` e injete via `PrismaService` no NestJS. O único padrão permitido é a **transação interativa**: `set_config(..., true)` e todas as queries seguintes usam o mesmo `tx`, portanto a mesma conexão. Isso é seguro com connection pooling (PgBouncer / Prisma Pool), porque o GUC fica restrito à transação (`SET LOCAL`).

Não use `$extends` + `$transaction([...])` em lote com `query(args)` do client base. Nesse formato, `query(args)` pode sair em outra conexão do pool, sem o `set_config` da transação, e o RLS passa a negar ou, pior, a consultar sem o tenant correto.

```typescript
import { Prisma, PrismaClient } from '@prisma/client';

export type RlsContext =
  | { mode: 'TENANT'; tenantId: string }
  | { mode: 'PLATFORM_ADMIN' };

export async function withRlsContext<T>(
  prisma: PrismaClient,
  ctx: RlsContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    if (ctx.mode === 'PLATFORM_ADMIN') {
      await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'true', true)`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
    } else {
      await tx.$executeRaw`SELECT set_config('app.is_platform_admin', 'false', true)`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true)`;
    }
    return fn(tx);
  });
}

export async function withTenantTransaction<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withRlsContext(prisma, { mode: 'TENANT', tenantId }, fn);
}
```

Todo service operacional recebe o `tenantId` do JWT e executa as queries Prisma **somente** pelo `tx` devolvido por `withTenantTransaction`. O Backoffice usa `withRlsContext(..., { mode: 'PLATFORM_ADMIN' })`.

### 4.1 Login do escritório antes de existir `tenant_id`

`tenant_users` tem RLS e a unicidade de e-mail é `(tenant_id, email)`, então o mesmo e-mail pode existir em mais de um escritório. No `POST /api/auth/login` ainda não há JWT nem `app.tenant_id`. Um `findFirst({ where: { email } })` com `app_user` não enxerga a linha.

Fluxo obrigatório:

1. O body envia `{ email, password, tenantSlug? }`.
2. O `AuthService` chama `SELECT * FROM auth_lookup_tenant_login($email, $tenantSlug)` com o client `app_user`. A função é `SECURITY DEFINER`, pertence ao role de migration e é o único caminho que lê `tenant_users`/`tenants` antes do contexto RLS.
3. Zero linhas, usuário inativo ou senha Argon2id inválida: `401 AUTH_INVALID_CREDENTIALS` (sem revelar se o e-mail existe).
4. Mais de uma linha e `tenantSlug` ausente: `409 AUTH_TENANT_SELECTION_REQUIRED` com a lista `{ tenantSlug, tenantName }` — sem hash, sem `tenant_id` interno além do slug.
5. Uma linha válida: abrir `withTenantTransaction(prisma, tenantId, ...)` e, só então, atualizar `last_login_at`, emitir cookies e gravar `audit_logs`.
6. Refresh (`auth_lookup_refresh_token`) e aceite de convite (`auth_lookup_invite`) seguem o mesmo padrão: lookup `SECURITY DEFINER` pelo hash, depois escrita já dentro de `withTenantTransaction`.

O cadastro (`POST /api/auth/register`) também ocorre antes do tenant existir. A Sprint 1 deve criar o `Tenant` + `TenantUser` inicial dentro de `withRlsContext` em modo `PLATFORM_ADMIN`, ou por função `SECURITY DEFINER` equivalente, e nunca com um `INSERT` solto sem contexto.

### Regra de verificação obrigatória (Teste de Isolamento RLS)

Todo PR que alterar `schema.prisma` ou migrations deve passar no teste de integração que:
1. Cria `Tenant A` e `Tenant B` com 1 cliente, 1 nota e 1 `audit_logs` cada, mais 1 log global com `tenant_id` nulo.
2. Executa `findMany()` via `withTenantTransaction` com `tenantId = Tenant A` **sem filtro `where`**.
3. Assegura que **zero** registros de `Tenant B` retornam, inclusive em `audit_logs`, e que o log global não aparece para o tenant (provando que o PostgreSQL RLS bloqueou no motor do banco).
4. Em modo `PLATFORM_ADMIN`, confirma que o Backoffice lê os logs dos dois tenants e o log global.
5. Tenta `UPDATE` e `DELETE` em `audit_logs` com `app_user` e confirma erro de permissão PostgreSQL.
6. Confirma que `findMany` em `tenant_users` filtrando só por e-mail, sem `withTenantTransaction` e sem a função `SECURITY DEFINER`, retorna zero linhas.
