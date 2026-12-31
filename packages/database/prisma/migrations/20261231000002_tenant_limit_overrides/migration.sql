-- Sprint 5 #69 (acréscimo Arquiteto #70 item 1): override de limites no tenant.
-- Ponto único de verdade com ou sem assinatura (inclui trial).
-- subscriptions.override_limits_json deixa de ser lido; permanece na tabela
-- para rollback simples e remoção futura após #70 em produção.

ALTER TABLE "tenants" ADD COLUMN "limit_overrides_json" JSONB;

-- Copia o override da assinatura mais recente de cada tenant (quando existir).
UPDATE "tenants" t
SET "limit_overrides_json" = s.override_limits_json
FROM (
  SELECT DISTINCT ON ("tenant_id")
    "tenant_id",
    "override_limits_json"
  FROM "subscriptions"
  ORDER BY "tenant_id", "created_at" DESC
) s
WHERE s."tenant_id" = t."id"
  AND s."override_limits_json" IS NOT NULL;
