-- Adiciona QUEUED ao status de entrega de relatórios (arquivo ainda não gerado pelo worker).
ALTER TYPE "ReportDeliveryStatus" ADD VALUE IF NOT EXISTS 'QUEUED' BEFORE 'GENERATED';

-- Default passa a QUEUED (worker promove para GENERATED após gravar o arquivo).
ALTER TABLE "reports" ALTER COLUMN "delivery_status" SET DEFAULT 'QUEUED';
