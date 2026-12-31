-- Sprint 5 #69: billing Asaas — eventos de webhook, pending plan e last_event_at

-- Enum de status do processamento do webhook
CREATE TYPE "BillingWebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- Colunas novas em subscriptions
ALTER TABLE "subscriptions"
  ADD COLUMN "pending_plan_id" UUID,
  ADD COLUMN "pending_plan_requested_at" TIMESTAMP(3),
  ADD COLUMN "last_event_at" TIMESTAMP(3);

CREATE INDEX "subscriptions_asaas_customer_id_idx" ON "subscriptions"("asaas_customer_id");

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_pending_plan_id_fkey"
  FOREIGN KEY ("pending_plan_id") REFERENCES "plans"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Tabela de eventos Asaas (plataforma; sem RLS; sem acesso de app_user)
CREATE TABLE "billing_webhook_events" (
  "id" UUID NOT NULL,
  "asaas_event_id" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "asaas_sub_id" TEXT,
  "asaas_payment_id" TEXT,
  "subscription_id" UUID,
  "tenant_id" UUID,
  "payload_json" JSONB NOT NULL,
  "event_created_at" TIMESTAMP(3),
  "status" "BillingWebhookStatus" NOT NULL DEFAULT 'RECEIVED',
  "ignored_reason" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMP(3),

  CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "billing_webhook_events_asaas_event_id_key"
  ON "billing_webhook_events"("asaas_event_id");
CREATE INDEX "billing_webhook_events_subscription_id_status_received_at_idx"
  ON "billing_webhook_events"("subscription_id", "status", "received_at");
CREATE INDEX "billing_webhook_events_status_received_at_idx"
  ON "billing_webhook_events"("status", "received_at");

-- Grants: apenas platform_user; app_user sem acesso
REVOKE ALL ON TABLE "billing_webhook_events" FROM app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "billing_webhook_events" TO platform_user;
