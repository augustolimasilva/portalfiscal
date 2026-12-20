-- =====================================================================
-- Roles: postgres (DDL) | app_user (tenant RLS) | platform_user (BYPASSRLS)
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'platform_user') THEN
    CREATE ROLE platform_user LOGIN PASSWORD 'platform_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
  END IF;
END $$;

ALTER ROLE app_user WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD 'app_password';
ALTER ROLE platform_user WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS
  PASSWORD 'platform_password';

-- Permissões mínimas: revogar tudo e conceder por tabela
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM app_user, platform_user;
GRANT USAGE ON SCHEMA public TO app_user, platform_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user, platform_user;

-- _prisma_migrations: nenhum privilégio para app_user / platform_user
-- (sem GRANT — permanece inacessível)

-- Tabelas exclusivas da plataforma
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE platform_users TO platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE support_impersonations TO platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE crm_leads TO platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE crm_notes TO platform_user;

-- Catálogos / planos / cache: leitura para app_user; CRUD para platform_user
GRANT SELECT ON TABLE plans TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE plans TO platform_user;

GRANT SELECT ON TABLE fiscal_rule_versions TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE fiscal_rule_versions TO platform_user;

GRANT SELECT ON TABLE fiscal_catalog_tables TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE fiscal_catalog_tables TO platform_user;

GRANT SELECT ON TABLE ai_classification_cache TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ai_classification_cache TO platform_user;

-- tenants: app_user só SELECT + UPDATE em colunas whitelisted; platform_user CRUD
GRANT SELECT ON TABLE tenants TO app_user;
GRANT UPDATE (
  name,
  logo_url,
  primary_color_hex,
  open_queue_enabled,
  settings_json,
  updated_at
) ON TABLE tenants TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenants TO platform_user;

-- 20 tabelas operacionais: CRUD para ambos (app_user sob RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant_users TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE subscriptions TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE clients TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE client_assignments TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE client_product_catalog TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE xml_batches TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE invoices TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE invoice_items TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE fiscal_findings TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE reconciliation_runs TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE pricing_simulations TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE simples_simulations TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE reports TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ai_usage_logs TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE integration_credentials TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE capture_jobs TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE notification_messages TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE api_keys TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE webhook_endpoints TO app_user, platform_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE webhook_deliveries TO app_user, platform_user;

-- audit_logs: append-only (SELECT + INSERT) para ambos
GRANT SELECT, INSERT ON TABLE audit_logs TO app_user, platform_user;

-- =====================================================================
-- RLS: ENABLE + FORCE; policies vinculadas a app_user (sem is_platform_admin)
-- =====================================================================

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
       TO app_user
       USING (
         tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid
       )
       WITH CHECK (
         tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid
       );',
      tbl
    );
  END LOOP;
END $$;

-- tenants: SELECT + UPDATE para app_user (sem INSERT/DELETE na policy)
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self_policy ON tenants;
DROP POLICY IF EXISTS tenant_select_policy ON tenants;
DROP POLICY IF EXISTS tenant_update_policy ON tenants;

CREATE POLICY tenant_select_policy ON tenants
  FOR SELECT
  TO app_user
  USING (
    id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY tenant_update_policy ON tenants
  FOR UPDATE
  TO app_user
  USING (
    id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- audit_logs: SELECT + INSERT para app_user (UPDATE/DELETE sem grant e sem policy)
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select_policy ON audit_logs;
CREATE POLICY audit_logs_select_policy ON audit_logs
  FOR SELECT
  TO app_user
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS audit_logs_insert_policy ON audit_logs;
CREATE POLICY audit_logs_insert_policy ON audit_logs
  FOR INSERT
  TO app_user
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- =====================================================================
-- Lookups SECURITY DEFINER (pré-tenant) — apenas EXECUTE para app_user
-- =====================================================================

CREATE OR REPLACE FUNCTION public.auth_lookup_tenant_user_by_email(p_email text)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  password_hash text,
  role text,
  status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    u.id,
    u.tenant_id,
    u.password_hash,
    u.role::text,
    CASE WHEN u.active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status
  FROM public.tenant_users u
  WHERE lower(u.email) = lower(p_email);
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_tenant_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_tenant_user_by_email(text) TO app_user;

CREATE OR REPLACE FUNCTION public.auth_lookup_tenant_user_by_refresh_token_hash(
  p_refresh_token_hash text
)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  email text,
  role text,
  status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    u.id,
    u.tenant_id,
    u.email,
    u.role::text,
    CASE WHEN u.active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status
  FROM public.tenant_users u
  WHERE u.refresh_token_hash = p_refresh_token_hash;
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_tenant_user_by_refresh_token_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_tenant_user_by_refresh_token_hash(text) TO app_user;

CREATE OR REPLACE FUNCTION public.auth_lookup_tenant_user_by_invite_token_hash(
  p_invite_token_hash text
)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  email text,
  role text,
  invite_expires_at timestamptz,
  status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    u.id,
    u.tenant_id,
    u.email,
    u.role::text,
    u.invite_expires_at,
    CASE WHEN u.active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status
  FROM public.tenant_users u
  WHERE u.invite_token_hash = p_invite_token_hash;
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_tenant_user_by_invite_token_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_tenant_user_by_invite_token_hash(text) TO app_user;

-- Índices compostos (Backoffice RF-24 / Pareto RF-11)
CREATE INDEX IF NOT EXISTS idx_invoices_backoffice_month
  ON invoices (tenant_id, client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_findings_pareto_open
  ON fiscal_findings (tenant_id, client_id, competence, risk_brl DESC)
  WHERE status IN ('OPEN', 'IN_REVIEW', 'MANUAL_REVIEW');

CREATE INDEX IF NOT EXISTS idx_batches_establishment_latest
  ON xml_batches (client_id, created_at DESC)
  WHERE client_id IS NOT NULL;
