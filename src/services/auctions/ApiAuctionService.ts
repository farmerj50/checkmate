import { api } from '../../lib/api';
import { errorField } from '../../utils/errors';
import type { AuctionService } from './AuctionService';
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

/**
 * Real implementation against backend/src/routes/auctions.ts. Same rule as
 * ApiSocialService: every envelope is asserted with `expect()` so a contract
 * drift fails loudly instead of rendering as "no auctions".
 */
function expect<T>(data: unknown, keys: (keyof T)[], context: string): T {
  const missing = keys.filter((k) => data == null || typeof data !== 'object' || !(k in data));
  if (missing.length > 0) {
    throw new Error(
      `ApiAuctionService.${context}: unexpected response — missing ${missing.join(', ')}. Got: ${JSON.stringify(data)}`
    );
  }
  return data as T;
}

const base = (auctionId: string) => `/auctions/${encodeURIComponent(auctionId)}`;

export class ApiAuctionService implements AuctionService {
  // GET /api/auctions/active -> { auctions }
  async listActive(): Promise<DateAuctionSummary[]> {
    const raw = await api.get<unknown>('/auctions/active');
    return expect<{ auctions: DateAuctionSummary[] }>(raw, ['auctions'], 'listActive').auctions;
  }

  // GET /api/auctions/me -> MyAuctions
  async getMine(): Promise<MyAuctions> {
    const raw = await api.get<unknown>('/auctions/me');
    return expect<MyAuctions>(raw, ['hosting', 'canOpen', 'blockedReason', 'cooldownEndsAt', 'participating'], 'getMine');
  }

  // GET /api/auctions/:id -> { auction, viewer, host? }
  async getAuction(auctionId: string): Promise<AuctionDetail | null> {
    try {
      const raw = await api.get<unknown>(base(auctionId));
      return expect<AuctionDetail>(raw, ['auction', 'viewer'], 'getAuction');
    } catch (err: unknown) {
      if (errorField(err, 'status') === 404) return null;
      throw err;
    }
  }

  // POST /api/auctions -> 201 { auction }
  async openAuction(): Promise<DateAuctionSummary> {
    const raw = await api.post<unknown>('/auctions', {});
    return expect<{ auction: DateAuctionSummary }>(raw, ['auction'], 'openAuction').auction;
  }

  // POST /api/auctions/:id/bids { text } -> 201 { placement: 'BID', bid } | { placement: 'QUEUED', queue }
  async placeBid(auctionId: string, text: string): Promise<PlaceBidResult> {
    const raw = await api.post<unknown>(`${base(auctionId)}/bids`, { text });
    const data = expect<PlaceBidResult>(raw, ['placement'], 'placeBid');
    if (data.placement === 'BID') expect<{ bid: unknown }>(data, ['bid'], 'placeBid');
    else expect<{ queue: unknown }>(data, ['queue'], 'placeBid');
    return data;
  }

  // POST /api/auctions/:id/entrance-requests -> 201 { entranceRequest }
  async requestEntrance(auctionId: string): Promise<MyEntranceRequest> {
    const raw = await api.post<unknown>(`${base(auctionId)}/entrance-requests`, {});
    return expect<{ entranceRequest: MyEntranceRequest }>(raw, ['entranceRequest'], 'requestEntrance').entranceRequest;
  }

  // PATCH /api/auctions/:id/entrance-requests/:requestId { action } -> { entranceRequest }
  async respondToEntrance(auctionId: string, requestId: string, action: 'accept' | 'deny'): Promise<MyEntranceRequest> {
    const raw = await api.patch<unknown>(`${base(auctionId)}/entrance-requests/${encodeURIComponent(requestId)}`, { action });
    return expect<{ entranceRequest: MyEntranceRequest }>(raw, ['entranceRequest'], 'respondToEntrance').entranceRequest;
  }

  // DELETE /api/auctions/:id/bids/:bidId -> { rejectedId, promoted, admitted }
  async rejectBid(auctionId: string, bidId: string): Promise<RejectBidResult> {
    const raw = await api.delete<unknown>(`${base(auctionId)}/bids/${encodeURIComponent(bidId)}`);
    return expect<RejectBidResult>(raw, ['rejectedId', 'promoted', 'admitted'], 'rejectBid');
  }

  // POST /api/auctions/:id/bids/:bidId/report { description? } -> 201 { report }
  async reportBid(auctionId: string, bidId: string, description?: string): Promise<void> {
    const raw = await api.post<unknown>(`${base(auctionId)}/bids/${encodeURIComponent(bidId)}/report`, description ? { description } : {});
    expect<{ report: unknown }>(raw, ['report'], 'reportBid');
  }

  // POST /api/auctions/:id/select/:bidId -> { auctionId, winningBidId, matchId, notSelected }
  async selectWinner(auctionId: string, bidId: string): Promise<SelectWinnerResult> {
    const raw = await api.post<unknown>(`${base(auctionId)}/select/${encodeURIComponent(bidId)}`, {});
    return expect<SelectWinnerResult>(raw, ['auctionId', 'winningBidId', 'matchId'], 'selectWinner');
  }

  // GET /api/users/me/accountability -> AccountabilityDetails
  async getAccountability(): Promise<AccountabilityDetails> {
    const raw = await api.get<unknown>('/users/me/accountability');
    return expect<AccountabilityDetails>(raw, ['tier', 'activeRecordCount', 'earliestExpiresAt', 'records'], 'getAccountability');
  }

  // GET /api/date-confirmations/by-match/:matchId -> { dateConfirmation }
  async getDateConfirmation(matchId: string): Promise<DateConfirmationView | null> {
    try {
      const raw = await api.get<unknown>(`/date-confirmations/by-match/${encodeURIComponent(matchId)}`);
      return expect<{ dateConfirmation: DateConfirmationView }>(raw, ['dateConfirmation'], 'getDateConfirmation').dateConfirmation;
    } catch (err: unknown) {
      if (errorField(err, 'status') === 404) return null;
      throw err;
    }
  }

  // POST /api/date-confirmations/:id/respond { didItHappen } -> { dateConfirmation }
  async respondToDateConfirmation(confirmationId: string, didItHappen: boolean): Promise<DateConfirmationView> {
    const raw = await api.post<unknown>(`/date-confirmations/${encodeURIComponent(confirmationId)}/respond`, { didItHappen });
    return expect<{ dateConfirmation: DateConfirmationView }>(raw, ['dateConfirmation'], 'respondToDateConfirmation').dateConfirmation;
  }

  // POST /api/no-show-records/:id/dispute -> { disputeStatus, accountability }
  async disputeNoShow(recordId: string): Promise<AccountabilityStatus> {
    const raw = await api.post<unknown>(`/no-show-records/${encodeURIComponent(recordId)}/dispute`, {});
    return expect<{ accountability: AccountabilityStatus }>(raw, ['accountability'], 'disputeNoShow').accountability;
  }
}
