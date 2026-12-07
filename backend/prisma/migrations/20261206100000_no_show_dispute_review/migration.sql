-- Pending disputes keep their accountability effect until an authorized review.
CREATE TYPE "NoShowDisputeStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "no_show_records"
  ADD COLUMN "disputeStatus" "NoShowDisputeStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "disputeResolvedAt" TIMESTAMP(3),
  ADD COLUMN "disputeReportId" TEXT;

-- Preserve the meaning of any disputes approved under the previous workflow.
UPDATE "no_show_records"
SET "disputeStatus" = 'APPROVED', "disputeResolvedAt" = COALESCE("disputedAt", CURRENT_TIMESTAMP)
WHERE "disputed" = true;

CREATE UNIQUE INDEX "no_show_records_disputeReportId_key" ON "no_show_records"("disputeReportId");
ALTER TABLE "no_show_records" ADD CONSTRAINT "no_show_records_disputeReportId_fkey"
  FOREIGN KEY ("disputeReportId") REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
