-- A pair can win more than one auction while sharing the same Match row.
-- auctionId remains unique, preserving idempotency per auction occurrence.
DROP INDEX "date_confirmations_matchId_key";
CREATE INDEX "date_confirmations_matchId_promptAt_idx" ON "date_confirmations"("matchId", "promptAt");
