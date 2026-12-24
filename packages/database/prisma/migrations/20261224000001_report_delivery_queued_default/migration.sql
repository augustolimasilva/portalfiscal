-- Default passa a QUEUED (worker promove para GENERATED após gravar o arquivo).
-- Executado após o commit do valor QUEUED no enum ReportDeliveryStatus.
ALTER TABLE "reports" ALTER COLUMN "delivery_status" SET DEFAULT 'QUEUED';
