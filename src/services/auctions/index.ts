import { ApiAuctionService } from './ApiAuctionService';
import type { AuctionService } from './AuctionService';

/**
 * Live against backend/src/routes/auctions.ts. MockAuctionService is a
 * type-correct in-memory stand-in for UI-only work: swap the line below to
 * `new MockAuctionService()` if the backend isn't reachable. Screens import
 * `auctionService` from here and never touch either implementation directly.
 */
export const auctionService: AuctionService = new ApiAuctionService();

export type { AuctionService } from './AuctionService';
export { AUCTION_LIMITS } from './types';
export type {
  AccountabilityDetails,
  AccountabilityTier,
  DateConfirmationView,
  NoShowRecordItem,
  AuctionDetail,
  AuctionEntranceRequestItem,
  AuctionErrorCode,
  AuctionHostBid,
  AuctionHostView,
  AuctionViewer,
  DateAuctionSummary,
  MyAuctions,
  ParticipationStatus,
  PlaceBidResult,
  RejectBidResult,
} from './types';
