-- Adiciona QUEUED ao status de entrega de relatórios (arquivo ainda não gerado pelo worker).
-- O DEFAULT da coluna NÃO pode ser alterado nesta mesma transação:
-- PostgreSQL exige que o novo valor do enum já esteja commitado.
ALTER TYPE "ReportDeliveryStatus" ADD VALUE IF NOT EXISTS 'QUEUED' BEFORE 'GENERATED';
