-- Reserva otimista de checkout (B3): evita N POSTs paralelos criarem N
-- assinaturas Asaas enquanto o HTTP fica fora da transação Prisma.
-- A marca expira sozinha (lógica na aplicação) e pode ser limpa no falha/timeout.

ALTER TABLE "tenants"
  ADD COLUMN "checkout_in_progress_at" TIMESTAMPTZ,
  ADD COLUMN "checkout_in_progress_token" TEXT;

-- app_user já tem UPDATE whitelist em tenants; inclui as colunas de lease.
GRANT UPDATE (
  "checkout_in_progress_at",
  "checkout_in_progress_token"
) ON TABLE "tenants" TO app_user;
