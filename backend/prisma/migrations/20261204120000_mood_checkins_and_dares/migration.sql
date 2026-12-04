-- CreateEnum
CREATE TYPE "MoodValue" AS ENUM ('GREAT', 'MEH', 'ROUGH', 'WILD');

-- CreateEnum
CREATE TYPE "DareStatus" AS ENUM ('OPEN', 'CLAIMED', 'COMPLETED', 'EXPIRED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'DARE_CLAIMED';
ALTER TYPE "NotificationType" ADD VALUE 'DARE_COMPLETED';

-- CreateTable
CREATE TABLE "mood_checkins" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mood" "MoodValue" NOT NULL,
    "generatedText" TEXT NOT NULL,
    "postId" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mood_checkins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dares" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" "DareStatus" NOT NULL DEFAULT 'OPEN',
    "claimedById" TEXT,
    "proofPostId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "dares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mood_checkins_postId_key" ON "mood_checkins"("postId");

-- CreateIndex
CREATE INDEX "mood_checkins_userId_date_idx" ON "mood_checkins"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "dares_proofPostId_key" ON "dares"("proofPostId");

-- CreateIndex
CREATE INDEX "dares_creatorId_status_idx" ON "dares"("creatorId", "status");

-- CreateIndex
CREATE INDEX "dares_claimedById_idx" ON "dares"("claimedById");

-- AddForeignKey
ALTER TABLE "mood_checkins" ADD CONSTRAINT "mood_checkins_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mood_checkins" ADD CONSTRAINT "mood_checkins_postId_fkey" FOREIGN KEY ("postId") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dares" ADD CONSTRAINT "dares_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dares" ADD CONSTRAINT "dares_claimedById_fkey" FOREIGN KEY ("claimedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dares" ADD CONSTRAINT "dares_proofPostId_fkey" FOREIGN KEY ("proofPostId") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

