import type {
  AccountabilityDetails,
  AccountabilityStatus,
  AuctionDetail,
  DateConfirmationView,
  DateAuctionSummary,
  MyAuctions,
  MyEntranceRequest,
  PlaceBidResult,
  RejectBidResult,
  SelectWinnerResult,
} from './types';

export interface AuctionService {
  /** Every open auction the viewer can see: spectator-safe teasers only. */
  listActive(): Promise<DateAuctionSummary[]>;
  /** The viewer's own auction (if hosting), whether they can open one, and auctions they're in. */
  getMine(): Promise<MyAuctions>;
  /** null when the auction doesn't exist or isn't visible to the viewer. */
  getAuction(auctionId: string): Promise<AuctionDetail | null>;

  /** "I'm in today": opt in to be auctioned for the next 24 hours. */
  openAuction(): Promise<DateAuctionSummary>;
  /** Pitch a date plan. Lands in the pool if there's room, otherwise in the FIFO queue. */
  placeBid(auctionId: string, text: string): Promise<PlaceBidResult>;
  /** Ask the host to let you in when you're outside their filters. */
  requestEntrance(auctionId: string): Promise<MyEntranceRequest>;

  // ── Host only ──
  respondToEntrance(auctionId: string, requestId: string, action: 'accept' | 'deny'): Promise<MyEntranceRequest>;
  rejectBid(auctionId: string, bidId: string): Promise<RejectBidResult>;
  reportBid(auctionId: string, bidId: string, description?: string): Promise<void>;
  selectWinner(auctionId: string, bidId: string): Promise<SelectWinnerResult>;

  // ── Date confirmation & accountability ──
  /** Your own tier and the records behind it. Never anyone else's. */
  getAccountability(): Promise<AccountabilityDetails>;
  /** The "did your date happen?" check for one of your matches; null if that match has none. */
  getDateConfirmation(matchId: string): Promise<DateConfirmationView | null>;
  respondToDateConfirmation(confirmationId: string, didItHappen: boolean): Promise<DateConfirmationView>;
  /** Dispute a record filed against you. It stops counting immediately. */
  disputeNoShow(recordId: string): Promise<AccountabilityStatus>;
}
