-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED');

-- CreateEnum
CREATE TYPE "TenantRole" AS ENUM ('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS');

-- CreateEnum
CREATE TYPE "TaxRegime" AS ENUM ('SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL', 'MEI');

-- CreateEnum
CREATE TYPE "EstablishmentType" AS ENUM ('MATRIZ', 'FILIAL');

-- CreateEnum
CREATE TYPE "BatchSource" AS ENUM ('UPLOAD_ZIP', 'UPLOAD_XML', 'SIEG', 'QIVE', 'FOCUS_NFE', 'NUVEM_FISCAL', 'PUBLIC_API');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIAL_ERROR', 'FAILED');

-- CreateEnum
CREATE TYPE "FiscalDocType" AS ENUM ('NFE', 'NFCE', 'NFSE', 'CTE');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'IGNORED', 'MANUAL_REVIEW');

-- CreateEnum
CREATE TYPE "CatalogApprovalStatus" AS ENUM ('PENDING_AI', 'AI_SUGGESTED', 'APPROVED', 'MANUAL_REVIEW');

-- CreateEnum
CREATE TYPE "ReportType" AS ENUM ('APURACAO_ASSISTIDA_PDF', 'PRECIFICACAO_2027_PDF', 'PRECIFICACAO_2027_ERP_CSV', 'PRECIFICACAO_2027_ERP_XLSX', 'SIMPLES_VS_REGULAR_PDF');

-- CreateEnum
CREATE TYPE "ReportDeliveryStatus" AS ENUM ('GENERATED', 'SENT_WHATSAPP', 'SENT_EMAIL', 'DOWNLOADED');

-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('CLASSIFY_CCLASSTRIB', 'EXPLAIN_FINDING', 'REPORT_EXECUTIVE_SUMMARY', 'PRICING_EXPLANATION');

-- CreateEnum
CREATE TYPE "AiProvider" AS ENUM ('OPENAI', 'ANTHROPIC', 'XAI');

-- CreateEnum
CREATE TYPE "IntegrationProvider" AS ENUM ('SIEG', 'QIVE', 'FOCUS_NFE', 'NUVEM_FISCAL', 'WHATSAPP_META');

-- CreateEnum
CREATE TYPE "CaptureJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('DRAFT', 'PENDING_CONFIRMATION', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'RETRYING', 'DEAD_LETTER');

-- CreateEnum
CREATE TYPE "LeadStage" AS ENUM ('NEW', 'TESTED_VALIDATOR', 'IN_TRIAL', 'PROPOSAL', 'ACTIVE', 'LOST');

-- CreateEnum
CREATE TYPE "ImpersonationMode" AS ENUM ('READ_ONLY', 'DIAGNOSTIC_RETRY');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('TENANT_USER', 'PLATFORM_USER', 'API_KEY', 'SYSTEM');

-- CreateTable
CREATE TABLE "platform_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "totp_secret_enc" TEXT,
    "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "refresh_token_hash" TEXT,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "max_clients" INTEGER NOT NULL,
    "max_xmls_month" INTEGER NOT NULL,
    "max_ai_credits" INTEGER NOT NULL,
    "features_json" JSONB NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_rule_versions" (
    "id" UUID NOT NULL,
    "rtc_regular_version" TEXT NOT NULL,
    "rtc_simples_version" TEXT NOT NULL,
    "cclasstrib_date" DATE NOT NULL,
    "siscomex_ncm_date" DATE NOT NULL,
    "checksum_sha256" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "deployed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_catalog_tables" (
    "id" UUID NOT NULL,
    "fiscal_rule_version_id" UUID NOT NULL,
    "table_kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "parent_code" TEXT,
    "description" TEXT NOT NULL,
    "legal_basis_ref" TEXT,
    "legal_basis_text" TEXT,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "is_manual_override" BOOLEAN NOT NULL DEFAULT false,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "fiscal_catalog_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_classification_cache" (
    "id" UUID NOT NULL,
    "cache_hash" TEXT NOT NULL,
    "ncm" VARCHAR(8) NOT NULL,
    "normalized_description" TEXT NOT NULL,
    "cfop" VARCHAR(4) NOT NULL,
    "fiscal_rule_version_id" UUID NOT NULL,
    "response_json" JSONB NOT NULL,
    "provider" "AiProvider" NOT NULL,
    "model" TEXT NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_hit_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_classification_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_leads" (
    "id" UUID NOT NULL,
    "office_name" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "whatsapp" TEXT,
    "cnpj" VARCHAR(14),
    "source" TEXT NOT NULL,
    "stage" "LeadStage" NOT NULL DEFAULT 'NEW',
    "estimated_cnpjs" INTEGER,
    "validator_risk_brl" DECIMAL(14,2),
    "owner_id" UUID,
    "converted_tenant_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_notes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_impersonations" (
    "id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "mode" "ImpersonationMode" NOT NULL DEFAULT 'READ_ONLY',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "ip_address" TEXT,

    CONSTRAINT "support_impersonations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "cnpj" VARCHAR(14) NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "TenantStatus" NOT NULL DEFAULT 'TRIAL',
    "logo_url" TEXT,
    "primary_color_hex" TEXT DEFAULT '#10B981',
    "open_queue_enabled" BOOLEAN NOT NULL DEFAULT false,
    "settings_json" JSONB NOT NULL DEFAULT '{}',
    "trial_ends_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_users" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "crc_number" TEXT,
    "password_hash" TEXT,
    "role" "TenantRole" NOT NULL,
    "totp_secret_enc" TEXT,
    "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "email_verified_at" TIMESTAMP(3),
    "invite_token_hash" TEXT,
    "invite_expires_at" TIMESTAMP(3),
    "refresh_token_hash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "asaas_customer_id" TEXT,
    "asaas_sub_id" TEXT,
    "status" TEXT NOT NULL,
    "current_period_end" TIMESTAMP(3),
    "override_limits_json" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cnpj" VARCHAR(14) NOT NULL,
    "razao_social" TEXT NOT NULL,
    "nome_fantasia" TEXT,
    "establishment_type" "EstablishmentType" NOT NULL DEFAULT 'MATRIZ',
    "tax_regime" "TaxRegime" NOT NULL,
    "cnae_principal" VARCHAR(10),
    "uf" VARCHAR(2),
    "contact_name" TEXT,
    "contact_email" TEXT,
    "contact_whatsapp" TEXT,
    "whatsapp_opt_in_at" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_product_catalog" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "product_code" TEXT,
    "ncm" VARCHAR(8) NOT NULL,
    "cfop_default" VARCHAR(4),
    "normalized_description" TEXT NOT NULL,
    "sample_description" TEXT NOT NULL,
    "suggested_cst" VARCHAR(6),
    "suggested_cclasstrib" VARCHAR(12),
    "ai_confidence" INTEGER,
    "ai_explanation" TEXT,
    "legal_basis_ref" TEXT,
    "approved_cst" VARCHAR(6),
    "approved_cclasstrib" VARCHAR(12),
    "approved_by" UUID,
    "approved_at" TIMESTAMP(3),
    "status" "CatalogApprovalStatus" NOT NULL DEFAULT 'PENDING_AI',
    "fiscal_rule_version_id" UUID,
    "occurrences_count" INTEGER NOT NULL DEFAULT 1,
    "total_volume_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_product_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xml_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "source" "BatchSource" NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'QUEUED',
    "competence" VARCHAR(7) NOT NULL,
    "total_files" INTEGER NOT NULL DEFAULT 0,
    "processed_files" INTEGER NOT NULL DEFAULT 0,
    "failed_files" INTEGER NOT NULL DEFAULT 0,
    "avg_rtc_latency_ms" INTEGER,
    "r2_archive_key" TEXT,
    "error_summary" TEXT,
    "uploaded_by" UUID,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "xml_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "batch_id" UUID,
    "access_key_44" VARCHAR(44) NOT NULL,
    "doc_type" "FiscalDocType" NOT NULL,
    "direction" VARCHAR(10) NOT NULL,
    "competence" VARCHAR(7) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "issuer_cnpj" VARCHAR(14) NOT NULL,
    "recipient_cnpj" VARCHAR(14),
    "total_amount_brl" DECIMAL(14,2) NOT NULL,
    "declared_cbs_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "declared_ibs_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "calc_cbs_brl" DECIMAL(14,2),
    "calc_ibs_brl" DECIMAL(14,2),
    "r2_xml_key" TEXT NOT NULL,
    "xsd_valid" BOOLEAN NOT NULL DEFAULT true,
    "rtc_latency_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "item_number" INTEGER NOT NULL,
    "product_code" TEXT,
    "x_prod" TEXT NOT NULL,
    "ncm" VARCHAR(8) NOT NULL,
    "cfop" VARCHAR(4) NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unit_value_brl" DECIMAL(14,4) NOT NULL,
    "total_value_brl" DECIMAL(14,2) NOT NULL,
    "declared_cst" VARCHAR(6),
    "declared_cclasstrib" VARCHAR(12),
    "declared_cbs_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "declared_ibs_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "calc_cbs_brl" DECIMAL(14,2),
    "calc_ibs_brl" DECIMAL(14,2),

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_findings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "invoice_item_id" UUID,
    "competence" VARCHAR(7) NOT NULL,
    "fiscal_rule_version_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "severity" "FindingSeverity" NOT NULL,
    "risk_brl" DECIMAL(14,2) NOT NULL,
    "title" TEXT NOT NULL,
    "details_json" JSONB NOT NULL DEFAULT '{}',
    "legal_basis_ref" TEXT NOT NULL,
    "legal_basis_text" TEXT,
    "ai_explanation_json" JSONB,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "resolved_by" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "competence" VARCHAR(7) NOT NULL,
    "r2_source_json_key" TEXT NOT NULL,
    "matched_count" INTEGER NOT NULL DEFAULT 0,
    "divergent_count" INTEGER NOT NULL DEFAULT 0,
    "missing_in_system_count" INTEGER NOT NULL DEFAULT 0,
    "total_risk_brl" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "summary_json" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_simulations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "competence" VARCHAR(7) NOT NULL,
    "title" TEXT NOT NULL,
    "inputs_json" JSONB NOT NULL,
    "fixed_costs_json" JSONB NOT NULL,
    "result_json" JSONB NOT NULL,
    "ai_explanation" TEXT,
    "fiscal_rule_version_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pricing_simulations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simples_simulations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "reference_year" INTEGER NOT NULL,
    "premises_json" JSONB NOT NULL,
    "simples_result_json" JSONB NOT NULL,
    "regular_result_json" JSONB NOT NULL,
    "recommendation_summary" TEXT,
    "fiscal_rule_version_id" UUID NOT NULL,
    "simples_engine_version" TEXT NOT NULL,
    "regular_engine_version" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "simples_simulations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "competence" VARCHAR(7) NOT NULL,
    "type" "ReportType" NOT NULL,
    "title" TEXT NOT NULL,
    "r2_file_key" TEXT NOT NULL,
    "ai_summary_text" TEXT,
    "fiscal_rule_version_id" UUID NOT NULL,
    "generated_by" UUID NOT NULL,
    "delivery_status" "ReportDeliveryStatus" NOT NULL DEFAULT 'GENERATED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "user_id" UUID,
    "feature" "AiFeature" NOT NULL,
    "provider" "AiProvider" NOT NULL,
    "model" TEXT NOT NULL,
    "tokens_in" INTEGER NOT NULL DEFAULT 0,
    "tokens_out" INTEGER NOT NULL DEFAULT 0,
    "credits" INTEGER NOT NULL DEFAULT 1,
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_credentials" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "provider" "IntegrationProvider" NOT NULL,
    "label" TEXT NOT NULL,
    "credentials_enc" TEXT NOT NULL,
    "last_nsu" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capture_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "credential_id" UUID NOT NULL,
    "status" "CaptureJobStatus" NOT NULL DEFAULT 'QUEUED',
    "cursor_before" TEXT,
    "cursor_after" TEXT,
    "docs_found" INTEGER NOT NULL DEFAULT 0,
    "docs_imported" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capture_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_messages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "template_name" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "body_preview" TEXT NOT NULL,
    "variables_json" JSONB NOT NULL DEFAULT '{}',
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "provider_message_id" TEXT,
    "confirmed_by" UUID,
    "confirmed_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key_prefix" VARCHAR(16) NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[],
    "rate_limit_rpm" INTEGER NOT NULL DEFAULT 120,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_endpoints" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "secret_enc" TEXT NOT NULL,
    "events" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "event_name" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "http_status" INTEGER,
    "response_body" TEXT,
    "next_retry_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_type" "AuditActorType" NOT NULL,
    "actor_id" TEXT NOT NULL,
    "tenant_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_users_email_key" ON "platform_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE INDEX "fiscal_rule_versions_is_active_deployed_at_idx" ON "fiscal_rule_versions"("is_active", "deployed_at" DESC);

-- CreateIndex
CREATE INDEX "fiscal_catalog_tables_fiscal_rule_version_id_table_kind_par_idx" ON "fiscal_catalog_tables"("fiscal_rule_version_id", "table_kind", "parent_code");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_catalog_tables_fiscal_rule_version_id_table_kind_cod_key" ON "fiscal_catalog_tables"("fiscal_rule_version_id", "table_kind", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ai_classification_cache_cache_hash_key" ON "ai_classification_cache"("cache_hash");

-- CreateIndex
CREATE INDEX "ai_classification_cache_ncm_cfop_fiscal_rule_version_id_idx" ON "ai_classification_cache"("ncm", "cfop", "fiscal_rule_version_id");

-- CreateIndex
CREATE INDEX "crm_leads_stage_created_at_idx" ON "crm_leads"("stage", "created_at" DESC);

-- CreateIndex
CREATE INDEX "crm_leads_email_idx" ON "crm_leads"("email");

-- CreateIndex
CREATE INDEX "crm_notes_lead_id_created_at_idx" ON "crm_notes"("lead_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "support_impersonations_tenant_id_started_at_idx" ON "support_impersonations"("tenant_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "support_impersonations_platform_user_id_expires_at_idx" ON "support_impersonations"("platform_user_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_cnpj_key" ON "tenants"("cnpj");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE INDEX "tenant_users_email_idx" ON "tenant_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_users_tenant_id_email_key" ON "tenant_users"("tenant_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_asaas_sub_id_key" ON "subscriptions"("asaas_sub_id");

-- CreateIndex
CREATE INDEX "subscriptions_tenant_id_status_idx" ON "subscriptions"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "clients_tenant_id_tax_regime_idx" ON "clients"("tenant_id", "tax_regime");

-- CreateIndex
CREATE INDEX "clients_cnpj_idx" ON "clients"("cnpj");

-- CreateIndex
CREATE UNIQUE INDEX "clients_tenant_id_cnpj_key" ON "clients"("tenant_id", "cnpj");

-- CreateIndex
CREATE INDEX "client_assignments_tenant_id_user_id_idx" ON "client_assignments"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_assignments_tenant_id_client_id_user_id_key" ON "client_assignments"("tenant_id", "client_id", "user_id");

-- CreateIndex
CREATE INDEX "client_product_catalog_tenant_id_ncm_idx" ON "client_product_catalog"("tenant_id", "ncm");

-- CreateIndex
CREATE INDEX "client_product_catalog_tenant_id_client_id_status_idx" ON "client_product_catalog"("tenant_id", "client_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "client_product_catalog_tenant_id_client_id_ncm_normalized_d_key" ON "client_product_catalog"("tenant_id", "client_id", "ncm", "normalized_description");

-- CreateIndex
CREATE INDEX "xml_batches_tenant_id_client_id_created_at_idx" ON "xml_batches"("tenant_id", "client_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "xml_batches_status_created_at_idx" ON "xml_batches"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "invoices_tenant_id_client_id_competence_idx" ON "invoices"("tenant_id", "client_id", "competence");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_batch_id_idx" ON "invoices"("tenant_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_access_key_44_key" ON "invoices"("tenant_id", "access_key_44");

-- CreateIndex
CREATE INDEX "invoice_items_tenant_id_invoice_id_idx" ON "invoice_items"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoice_items_tenant_id_ncm_idx" ON "invoice_items"("tenant_id", "ncm");

-- CreateIndex
CREATE INDEX "fiscal_findings_tenant_id_client_id_competence_risk_brl_idx" ON "fiscal_findings"("tenant_id", "client_id", "competence", "risk_brl" DESC);

-- CreateIndex
CREATE INDEX "fiscal_findings_tenant_id_status_severity_idx" ON "fiscal_findings"("tenant_id", "status", "severity");

-- CreateIndex
CREATE INDEX "reconciliation_runs_tenant_id_client_id_competence_idx" ON "reconciliation_runs"("tenant_id", "client_id", "competence");

-- CreateIndex
CREATE INDEX "pricing_simulations_tenant_id_client_id_created_at_idx" ON "pricing_simulations"("tenant_id", "client_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "simples_simulations_tenant_id_client_id_reference_year_idx" ON "simples_simulations"("tenant_id", "client_id", "reference_year");

-- CreateIndex
CREATE INDEX "reports_tenant_id_client_id_competence_type_idx" ON "reports"("tenant_id", "client_id", "competence", "type");

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenant_id_created_at_idx" ON "ai_usage_logs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenant_id_client_id_created_at_idx" ON "ai_usage_logs"("tenant_id", "client_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "integration_credentials_tenant_id_provider_active_idx" ON "integration_credentials"("tenant_id", "provider", "active");

-- CreateIndex
CREATE INDEX "capture_jobs_tenant_id_client_id_created_at_idx" ON "capture_jobs"("tenant_id", "client_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "capture_jobs_status_created_at_idx" ON "capture_jobs"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notification_messages_tenant_id_client_id_created_at_idx" ON "notification_messages"("tenant_id", "client_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "api_keys_tenant_id_revoked_at_idx" ON "api_keys"("tenant_id", "revoked_at");

-- CreateIndex
CREATE INDEX "webhook_endpoints_tenant_id_active_idx" ON "webhook_endpoints"("tenant_id", "active");

-- CreateIndex
CREATE INDEX "webhook_deliveries_tenant_id_endpoint_id_created_at_idx" ON "webhook_deliveries"("tenant_id", "endpoint_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "webhook_deliveries_status_next_retry_at_idx" ON "webhook_deliveries"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_type_actor_id_idx" ON "audit_logs"("actor_type", "actor_id");

-- AddForeignKey
ALTER TABLE "fiscal_catalog_tables" ADD CONSTRAINT "fiscal_catalog_tables_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_classification_cache" ADD CONSTRAINT "ai_classification_cache_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "platform_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_notes" ADD CONSTRAINT "crm_notes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_notes" ADD CONSTRAINT "crm_notes_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_impersonations" ADD CONSTRAINT "support_impersonations_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_impersonations" ADD CONSTRAINT "support_impersonations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_users" ADD CONSTRAINT "tenant_users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_assignments" ADD CONSTRAINT "client_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_assignments" ADD CONSTRAINT "client_assignments_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_assignments" ADD CONSTRAINT "client_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "tenant_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_assignments" ADD CONSTRAINT "client_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "tenant_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_product_catalog" ADD CONSTRAINT "client_product_catalog_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_product_catalog" ADD CONSTRAINT "client_product_catalog_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xml_batches" ADD CONSTRAINT "xml_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xml_batches" ADD CONSTRAINT "xml_batches_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "xml_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_findings" ADD CONSTRAINT "fiscal_findings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_findings" ADD CONSTRAINT "fiscal_findings_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_findings" ADD CONSTRAINT "fiscal_findings_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_findings" ADD CONSTRAINT "fiscal_findings_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_simulations" ADD CONSTRAINT "pricing_simulations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_simulations" ADD CONSTRAINT "pricing_simulations_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_simulations" ADD CONSTRAINT "pricing_simulations_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simples_simulations" ADD CONSTRAINT "simples_simulations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simples_simulations" ADD CONSTRAINT "simples_simulations_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simples_simulations" ADD CONSTRAINT "simples_simulations_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_generated_by_fkey" FOREIGN KEY ("generated_by") REFERENCES "tenant_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_fiscal_rule_version_id_fkey" FOREIGN KEY ("fiscal_rule_version_id") REFERENCES "fiscal_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "tenant_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_credentials" ADD CONSTRAINT "integration_credentials_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "integration_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "tenant_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

