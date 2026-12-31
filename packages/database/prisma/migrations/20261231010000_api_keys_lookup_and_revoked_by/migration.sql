-- Sprint 5 #67: lookup pré-tenant de API Keys + revoked_by + key_prefix único

ALTER TABLE "api_keys"
  ADD COLUMN IF NOT EXISTS "revoked_by" UUID;

-- Prefixo exibível único (fp_live_<8 chars>)
CREATE UNIQUE INDEX IF NOT EXISTS "api_keys_key_prefix_key" ON "api_keys"("key_prefix");

-- Lookup SECURITY DEFINER pelo hash (CA-67.37): só campos necessários, sem key_hash
CREATE OR REPLACE FUNCTION public.auth_lookup_api_key_by_hash(p_key_hash text)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  scopes text[],
  rate_limit_rpm integer,
  revoked_at timestamp(3)
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT k.id, k.tenant_id, k.scopes, k.rate_limit_rpm, k.revoked_at
  FROM public.api_keys k
  WHERE k.key_hash = p_key_hash;
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_api_key_by_hash(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_api_key_by_hash(text) TO app_user;
