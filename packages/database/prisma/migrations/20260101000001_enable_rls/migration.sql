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

-- 5. RLS em audit_logs
-- SELECT: tenant só lê tenant_id = app.tenant_id; Backoffice usa app.is_platform_admin = 'true'.
-- INSERT: permitido para o tenant corrente ou para platform admin.
-- UPDATE/DELETE continuam revogados (append-only). Sem política, RLS também nega essas operações.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select_policy ON audit_logs;
CREATE POLICY audit_logs_select_policy ON audit_logs
  FOR SELECT
  USING (
    current_setting('app.is_platform_admin', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS audit_logs_insert_policy ON audit_logs;
CREATE POLICY audit_logs_insert_policy ON audit_logs
  FOR INSERT
  WITH CHECK (
    current_setting('app.is_platform_admin', true) = 'true'
    OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- 6. Lookups SECURITY DEFINER estreitos (pré-tenant)
-- tenant_users tem RLS; app_user NÃO recebe BYPASSRLS nem política ampla de SELECT.
-- Estas funções são o único caminho de leitura pré-tenant. Pertencem ao role de
-- migration (superuser), porque FORCE ROW LEVEL SECURITY também vale para o owner.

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

-- Lookup estreito para POST /api/auth/refresh (hash do refresh token)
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

-- Lookup estreito para POST /api/auth/invites/accept (hash do token de convite)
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

-- 7. Índices compostos adicionais de alta performance para Backoffice (RF-24) e Pareto (RF-11)
CREATE INDEX IF NOT EXISTS idx_invoices_backoffice_month
  ON invoices (tenant_id, client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_findings_pareto_open
  ON fiscal_findings (tenant_id, client_id, competence, risk_brl DESC)
  WHERE status IN ('OPEN', 'IN_REVIEW', 'MANUAL_REVIEW');

CREATE INDEX IF NOT EXISTS idx_batches_establishment_latest
  ON xml_batches (client_id, created_at DESC)
  WHERE client_id IS NOT NULL;
