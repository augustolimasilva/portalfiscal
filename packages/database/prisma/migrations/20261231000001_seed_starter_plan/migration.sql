-- Sprint 5 #69: plano starter em migration de dados idempotente.
-- Ambiente novo nunca fica sem cadastro de escritório só com `migrate deploy`.
-- ON CONFLICT DO NOTHING: nunca sobrescreve um starter alterado pelo backoffice.
INSERT INTO "plans" (
  "id",
  "code",
  "name",
  "price_cents",
  "max_clients",
  "max_xmls_month",
  "max_ai_credits",
  "features_json",
  "active",
  "created_at",
  "updated_at"
) VALUES (
  gen_random_uuid(),
  'starter',
  'Starter',
  9900,
  10,
  1000,
  100,
  '{}'::jsonb,
  true,
  NOW(),
  NOW()
)
ON CONFLICT ("code") DO NOTHING;
