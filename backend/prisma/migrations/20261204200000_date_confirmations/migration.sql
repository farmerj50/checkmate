-- CreateEnum
CREATE TYPE "DateConfirmationStatus" AS ENUM ('PENDING', 'CONFIRMED_BOTH', 'NO_SHOW_REPORTED', 'SILENT');

-- AlterEnum
ALTER TYPE "ReportReason" ADD VALUE 'NO_SHOW';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'DATE_CONFIRMATION_PROMPT';
ALTER TYPE "NotificationType" ADD VALUE 'ACCOUNTABILITY_RESTRICTED';

-- CreateTable
CREATE TABLE "date_confirmations" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "promptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "promptSentAt" TIMESTAMP(3),
    "windowClosesAt" TIMESTAMP(3) NOT NULL,
    "hostConfirmed" BOOLEAN,
    "bidderConfirmed" BOOLEAN,
    "status" "DateConfirmationStatus" NOT NULL DEFAULT 'PENDING',
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "date_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "no_show_records" (
    "id" TEXT NOT NULL,
    "dateConfirmationId" TEXT NOT NULL,
    "reportedUserId" TEXT NOT NULL,
    "reporterUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "disputed" BOOLEAN NOT NULL DEFAULT false,
    "disputedAt" TIMESTAMP(3),

    CONSTRAINT "no_show_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "date_confirmations_matchId_key" ON "date_confirmations"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "date_confirmations_auctionId_key" ON "date_confirmations"("auctionId");

-- CreateIndex
CREATE INDEX "date_confirmations_status_promptAt_idx" ON "date_confirmations"("status", "promptAt");

-- CreateIndex
CREATE INDEX "date_confirmations_status_windowClosesAt_idx" ON "date_confirmations"("status", "windowClosesAt");

-- CreateIndex
CREATE UNIQUE INDEX "no_show_records_dateConfirmationId_key" ON "no_show_records"("dateConfirmationId");

-- CreateIndex
CREATE INDEX "no_show_records_reportedUserId_expiresAt_idx" ON "no_show_records"("reportedUserId", "expiresAt");

-- AddForeignKey
ALTER TABLE "date_confirmations" ADD CONSTRAINT "date_confirmations_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_confirmations" ADD CONSTRAINT "date_confirmations_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "date_auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "no_show_records" ADD CONSTRAINT "no_show_records_dateConfirmationId_fkey" FOREIGN KEY ("dateConfirmationId") REFERENCES "date_confirmations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "no_show_records" ADD CONSTRAINT "no_show_records_reportedUserId_fkey" FOREIGN KEY ("reportedUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "no_show_records" ADD CONSTRAINT "no_show_records_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

