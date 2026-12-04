-- CreateEnum
CREATE TYPE "AuctionStatus" AS ENUM ('OPEN', 'RESOLVED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BidStatus" AS ENUM ('ACTIVE', 'REJECTED', 'WON');

-- CreateEnum
CREATE TYPE "BidSource" AS ENUM ('POOL', 'ENTRANCE');

-- CreateEnum
CREATE TYPE "EntranceRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DENIED');

-- CreateEnum
CREATE TYPE "QueueEntryStatus" AS ENUM ('WAITING', 'PROMOTED', 'EXPIRED');

-- AlterEnum
ALTER TYPE "ReportReason" ADD VALUE 'MONEY_OR_GIFT_OFFER';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'AUCTION_ENTRANCE_REQUEST';
ALTER TYPE "NotificationType" ADD VALUE 'AUCTION_ENTRANCE_ACCEPTED';
ALTER TYPE "NotificationType" ADD VALUE 'AUCTION_WON';
ALTER TYPE "NotificationType" ADD VALUE 'AUCTION_BID_NOT_SELECTED';

-- CreateTable
CREATE TABLE "date_auctions" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "status" "AuctionStatus" NOT NULL DEFAULT 'OPEN',
    "opensAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "winningBidId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "date_auctions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_bids" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "source" "BidSource" NOT NULL,
    "status" "BidStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "auction_bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_entrance_requests" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "status" "EntranceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "auction_entrance_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auction_queue_entries" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" "QueueEntryStatus" NOT NULL DEFAULT 'WAITING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "promotedAt" TIMESTAMP(3),

    CONSTRAINT "auction_queue_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "date_auctions_winningBidId_key" ON "date_auctions"("winningBidId");

-- CreateIndex
CREATE INDEX "date_auctions_hostId_status_idx" ON "date_auctions"("hostId", "status");

-- CreateIndex
CREATE INDEX "date_auctions_status_closesAt_idx" ON "date_auctions"("status", "closesAt");

-- CreateIndex
CREATE INDEX "auction_bids_auctionId_status_source_idx" ON "auction_bids"("auctionId", "status", "source");

-- CreateIndex
CREATE UNIQUE INDEX "auction_bids_auctionId_bidderId_key" ON "auction_bids"("auctionId", "bidderId");

-- CreateIndex
CREATE INDEX "auction_entrance_requests_auctionId_status_idx" ON "auction_entrance_requests"("auctionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "auction_entrance_requests_auctionId_requesterId_key" ON "auction_entrance_requests"("auctionId", "requesterId");

-- CreateIndex
CREATE INDEX "auction_queue_entries_auctionId_status_createdAt_idx" ON "auction_queue_entries"("auctionId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "auction_queue_entries_auctionId_userId_key" ON "auction_queue_entries"("auctionId", "userId");

-- AddForeignKey
ALTER TABLE "date_auctions" ADD CONSTRAINT "date_auctions_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_auctions" ADD CONSTRAINT "date_auctions_winningBidId_fkey" FOREIGN KEY ("winningBidId") REFERENCES "auction_bids"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "date_auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_entrance_requests" ADD CONSTRAINT "auction_entrance_requests_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "date_auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_entrance_requests" ADD CONSTRAINT "auction_entrance_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_queue_entries" ADD CONSTRAINT "auction_queue_entries_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "date_auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_queue_entries" ADD CONSTRAINT "auction_queue_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

