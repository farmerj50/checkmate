import type {
  AccountabilityStatus,
  AccountabilityTier,
  DateConfirmationItem,
  AuctionBidFull,
  AuctionBidTeaser,
  AuctionEntranceRequestItem,
  AuctionHostBid,
  BidSource,
  BidStatus,
  DateAuctionSummary,
  EntranceRequestStatus,
} from '../../types';

export type {
  AuctionBidFull,
  AuctionBidTeaser,
  AuctionEntranceRequestItem,
  AuctionHostBid,
  DateAuctionSummary,
};

/** Mirrors backend/src/routes/auctions.ts. The server enforces these; the UI only displays them. */
export const AUCTION_LIMITS = {
  POOL_BID_CAP: 10,
  ENTRANCE_CAP: 3,
  BID_TEXT_MIN: 10,
  BID_TEXT_MAX: 300,
} as const;

export type AuctionViewerRole = 'HOST' | 'PARTICIPANT' | 'SPECTATOR';
export type AuctionEligibility = 'HOST' | 'POOL' | 'ENTRANCE_REQUIRED';
export type QueueEntryStatus = 'WAITING' | 'PROMOTED' | 'EXPIRED';

/** The current user's own bid: full text, no bidder profile (it's them). */
export type MyAuctionBid = Omit<AuctionBidFull, 'bidderId'>;

export interface MyEntranceRequest {
  id: string;
  status: EntranceRequestStatus;
  createdAt: string;
}

export interface AuctionViewer {
  role: AuctionViewerRole;
  eligibility: AuctionEligibility;
  bid: MyAuctionBid | null;
  queue: { status: QueueEntryStatus; position: number | null; text: string } | null;
  entranceRequest: MyEntranceRequest | null;
  poolFull: boolean;
  entranceSeatsFull: boolean;
  canBid: boolean;
  canRequestEntrance: boolean;
  /** True when your own accountability tier is what's stopping you from bidding here. */
  bidRestricted: boolean;
}

/** Only present when the viewer is the auctioned user. */
export interface AuctionHostView {
  bids: AuctionHostBid[];
  entranceRequests: AuctionEntranceRequestItem[];
  queueCount: number;
  poolActive: number;
  entranceSeatsUsed: number;
  winningBidId: string | null;
}

export interface AuctionDetail {
  auction: DateAuctionSummary;
  viewer: AuctionViewer;
  host?: AuctionHostView;
}

export type ParticipationStatus = 'BID_ACTIVE' | 'QUEUED' | 'ENTRANCE_PENDING' | 'ENTRANCE_ACCEPTED';
export type OpenBlockedReason = 'ALREADY_HOSTING' | 'ACCOUNTABILITY' | 'COOLDOWN' | 'AUCTIONS_FULL';

export interface MyAuctions {
  hosting: DateAuctionSummary | null;
  canOpen: boolean;
  blockedReason: OpenBlockedReason | null;
  cooldownEndsAt: string | null;
  /** Your own tier only. */
  accountabilityTier: AccountabilityTier;
  participating: { auction: DateAuctionSummary; myStatus: ParticipationStatus }[];
}

export type PlaceBidResult =
  | { placement: 'BID'; bid: MyAuctionBid }
  | { placement: 'QUEUED'; queue: { id: string; position: number } };

export interface RejectBidResult {
  rejectedId: string;
  /** The queued entry pulled into the pool (POOL rejections only). */
  promoted: { id: string; bidderId: string } | null;
  /** The entrance request auto-admitted (ENTRANCE rejections only). */
  admitted: { requestId: string; requesterId: string } | null;
}

export interface SelectWinnerResult {
  auctionId: string;
  winningBidId: string;
  matchId: string | null;
  notSelected: number;
}

/** Error codes the backend attaches to 4xx bodies as `code`. */
export type AuctionErrorCode =
  | Exclude<OpenBlockedReason, 'ACCOUNTABILITY'>
  | 'ACCOUNTABILITY_RESTRICTED'
  | 'ALREADY_RESPONDED'
  | 'ALREADY_RESOLVED'
  | 'WINDOW_CLOSED'
  | 'ALREADY_DISPUTED'
  | 'ALREADY_BID'
  | 'ENTRANCE_REQUIRED'
  | 'ENTRANCE_FULL'
  | 'ALREADY_REQUESTED'
  | 'ALREADY_ELIGIBLE';

export type { BidSource, BidStatus, EntranceRequestStatus };
export type { AccountabilityStatus, AccountabilityTier, DateConfirmationItem };

/** The "did your date happen?" check as the API returns it: the shared item plus your own answer. */
export interface DateConfirmationView extends DateConfirmationItem {
  promptAt: string;
  /** Only ever your own answer; the other person's is never sent. */
  myAnswer: boolean | null;
}

export interface NoShowRecordItem {
  id: string;
  createdAt: string;
  expiresAt: string;
  disputed: boolean;
  disputeStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  /** Who you were matched with for that date. */
  dateWith: { id: string; firstName: string };
}

/** GET /api/users/me/accountability — self-service only. */
export interface AccountabilityDetails extends AccountabilityStatus {
  decayDays: number;
  records: NoShowRecordItem[];
}
