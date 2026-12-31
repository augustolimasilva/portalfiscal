-- Sprint 5 #70: Backoffice / RF-24
-- - Metadados de suspensão manual no tenant
-- - Heartbeat e contador de reprocessamento em xml_batches

ALTER TABLE "tenants"
  ADD COLUMN IF NOT EXISTS "suspended_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "suspended_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "suspended_by" UUID;

-- Tenants já SUSPENDED são tratados como suspensão manual.
UPDATE "tenants"
SET
  "suspended_reason" = 'MANUAL',
  "suspended_at" = COALESCE("suspended_at", "updated_at")
WHERE "status" = 'SUSPENDED'
  AND "suspended_reason" IS NULL;

ALTER TABLE "xml_batches"
  ADD COLUMN IF NOT EXISTS "reprocess_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "xml_batches"
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);

UPDATE "xml_batches"
SET "updated_at" = COALESCE("finished_at", "started_at", "created_at")
WHERE "updated_at" IS NULL;

ALTER TABLE "xml_batches"
  ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "xml_batches"
  ALTER COLUMN "updated_at" SET NOT NULL;
