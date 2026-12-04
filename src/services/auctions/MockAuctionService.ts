import type { PublicUser } from '../../types';
import type { AuctionService } from './AuctionService';
import {
  AUCTION_LIMITS,
  type AccountabilityDetails,
  type AccountabilityStatus,
  type AuctionDetail,
  type DateConfirmationView,
  type DateAuctionSummary,
  type MyAuctions,
  type MyEntranceRequest,
  type PlaceBidResult,
  type RejectBidResult,
  type SelectWinnerResult,
} from './types';

/**
 * In-memory stand-in for UI-only work. Follows the same rules as the backend
 * (pool cap, entrance seats, FIFO backfill, teasers for non-hosts) closely
 * enough to click through every screen, but nothing persists across reloads
 * and there's no eligibility model: everyone but the host can bid directly.
 */
const NETWORK_DELAY_MS = 250;
const MOCK_ME_ID = 'me';
const TEASER_LENGTH = 40;

const delay = <T>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), NETWORK_DELAY_MS));

const fail = (status: number, error: string, code?: string): never => {
  throw Object.assign(new Error(error), { status, error, code });
};

const person = (id: string, firstName: string, age: number, location: string, bio: string): PublicUser => ({
  id, firstName, lastName: '', gender: 'OTHER', bio, occupation: undefined, education: undefined, height: undefined,
  profilePictures: [], profileVideos: [], profileVideo: undefined, interests: [], lookingFor: 'RELATIONSHIP',
  isVerified: false, age, location, lastActive: new Date().toISOString(),
});

const ME = person(MOCK_ME_ID, 'You', 29, 'Brooklyn, NY', '');

interface MockBid { id: string; bidder: PublicUser; text: string; source: 'POOL' | 'ENTRANCE'; status: 'ACTIVE' | 'REJECTED' | 'WON'; createdAt: string }
interface MockQueued { id: string; user: PublicUser; text: string; status: 'WAITING' | 'PROMOTED' | 'EXPIRED'; createdAt: string }
interface MockRequest { id: string; requester: PublicUser; status: 'PENDING' | 'ACCEPTED' | 'DENIED'; createdAt: string }
interface MockAuction {
  id: string; host: PublicUser; status: 'OPEN' | 'RESOLVED' | 'EXPIRED'; opensAt: string; closesAt: string;
  winningBidId: string | null; bids: MockBid[]; queue: MockQueued[]; requests: MockRequest[];
}

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600000).toISOString();

function seed(): MockAuction[] {
  const maya = person('u-maya', 'Maya', 27, 'Williamsburg, NY', 'Bookstores, bad karaoke, good dumplings.');
  const theo = person('u-theo', 'Theo', 31, 'Astoria, NY', 'Climber. Will make you pancakes.');
  const pitch = (bidder: PublicUser, text: string, minutesAgo: number): MockBid => ({
    id: nextId('bid'), bidder, text, source: 'POOL', status: 'ACTIVE',
    createdAt: new Date(Date.now() - minutesAgo * 60000).toISOString(),
  });
  return [
    {
      id: 'auction-maya', host: maya, status: 'OPEN', opensAt: hoursFromNow(-3), closesAt: hoursFromNow(21), winningBidId: null,
      bids: [
        pitch(person('u-1', 'Sam', 30, 'Greenpoint, NY', ''), 'Sunset kayak on the Hudson, then I cook you my grandmother\'s lasagna', 90),
        pitch(person('u-2', 'Jordan', 28, 'Bushwick, NY', ''), 'Vintage arcade night — loser buys the dumplings after', 40),
        pitch(person('u-3', 'Priya', 26, 'Fort Greene, NY', ''), 'Picnic in Prospect Park and a used-bookstore crawl', 10),
      ],
      queue: [], requests: [],
    },
    {
      id: 'auction-theo', host: theo, status: 'OPEN', opensAt: hoursFromNow(-20), closesAt: hoursFromNow(4), winningBidId: null,
      bids: [pitch(person('u-4', 'Riley', 33, 'LIC, NY', ''), 'Bouldering session followed by ramen and a rooftop walk', 300)],
      queue: [], requests: [],
    },
  ];
}

export class MockAuctionService implements AuctionService {
  private auctions: MockAuction[] = seed();

  private find(auctionId: string): MockAuction {
    return this.auctions.find((a) => a.id === auctionId) ?? fail(404, 'Auction not found');
  }
  private hostOnly(auctionId: string): MockAuction {
    const a = this.find(auctionId);
    if (a.host.id !== MOCK_ME_ID) fail(403, 'Only the auctioned user can do that');
    if (a.status !== 'OPEN') fail(409, 'This auction has ended');
    return a;
  }
  private seatsUsed(a: MockAuction): number {
    const entranceBids = a.bids.filter((b) => b.status === 'ACTIVE' && b.source === 'ENTRANCE').length;
    const awaiting = a.requests.filter((r) => r.status === 'ACCEPTED' && !a.bids.some((b) => b.bidder.id === r.requester.id)).length;
    return entranceBids + awaiting;
  }
  private summarize(a: MockAuction): DateAuctionSummary {
    const active = a.bids.filter((b) => b.status === 'ACTIVE');
    const newest = [...active].sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, 3);
    return {
      id: a.id, host: a.host, status: a.status, opensAt: a.opensAt, closesAt: a.closesAt, bidCount: active.length,
      teasers: a.status === 'OPEN'
        ? newest.map((b) => ({
            id: b.id, source: b.source,
            teaser: b.text.length > TEASER_LENGTH ? `${b.text.slice(0, TEASER_LENGTH).trimEnd()}…` : b.text,
          }))
        : [],
    };
  }

  async listActive(): Promise<DateAuctionSummary[]> {
    return delay(this.auctions.filter((a) => a.status === 'OPEN').map((a) => this.summarize(a)));
  }

  async getMine(): Promise<MyAuctions> {
    const hosting = this.auctions.find((a) => a.host.id === MOCK_ME_ID && a.status === 'OPEN');
    const participating = this.auctions
      .filter((a) => a.status === 'OPEN' && a.host.id !== MOCK_ME_ID)
      .flatMap((a): MyAuctions['participating'] => {
        if (a.bids.some((b) => b.bidder.id === MOCK_ME_ID && b.status === 'ACTIVE')) return [{ auction: this.summarize(a), myStatus: 'BID_ACTIVE' }];
        if (a.queue.some((q) => q.user.id === MOCK_ME_ID && q.status === 'WAITING')) return [{ auction: this.summarize(a), myStatus: 'QUEUED' }];
        return [];
      });
    return delay({
      hosting: hosting ? this.summarize(hosting) : null,
      canOpen: !hosting, blockedReason: hosting ? 'ALREADY_HOSTING' : null, cooldownEndsAt: null,
      accountabilityTier: 'NONE', participating,
    });
  }

  async getAuction(auctionId: string): Promise<AuctionDetail | null> {
    const a = this.auctions.find((x) => x.id === auctionId);
    if (!a) return delay(null);
    const isHost = a.host.id === MOCK_ME_ID;
    const myBid = a.bids.find((b) => b.bidder.id === MOCK_ME_ID);
    const myQueue = a.queue.find((q) => q.user.id === MOCK_ME_ID);
    const waiting = a.queue.filter((q) => q.status === 'WAITING');
    const poolActive = a.bids.filter((b) => b.status === 'ACTIVE' && b.source === 'POOL').length;
    const open = a.status === 'OPEN';
    const participating = !!myBid || !!myQueue;
    const detail: AuctionDetail = {
      auction: this.summarize(a),
      viewer: {
        role: isHost ? 'HOST' : participating ? 'PARTICIPANT' : 'SPECTATOR',
        eligibility: isHost ? 'HOST' : 'POOL',
        bid: myBid ? { id: myBid.id, text: myBid.text, source: myBid.source, status: myBid.status, createdAt: myBid.createdAt } : null,
        queue: myQueue ? { status: myQueue.status, position: myQueue.status === 'WAITING' ? waiting.indexOf(myQueue) + 1 : null, text: myQueue.text } : null,
        entranceRequest: null,
        poolFull: poolActive >= AUCTION_LIMITS.POOL_BID_CAP,
        entranceSeatsFull: this.seatsUsed(a) >= AUCTION_LIMITS.ENTRANCE_CAP,
        canBid: open && !isHost && !participating,
        canRequestEntrance: false,
        bidRestricted: false,
      },
    };
    if (isHost) {
      detail.host = {
        bids: a.bids.filter((b) => b.status !== 'REJECTED').map((b) => ({
          id: b.id, bidderId: b.bidder.id, bidder: b.bidder, text: b.text, source: b.source, status: b.status, createdAt: b.createdAt,
        })),
        entranceRequests: a.requests.filter((r) => r.status === 'PENDING' || (r.status === 'ACCEPTED' && !a.bids.some((b) => b.bidder.id === r.requester.id))),
        queueCount: waiting.length, poolActive, entranceSeatsUsed: this.seatsUsed(a), winningBidId: a.winningBidId,
      };
    }
    return delay(detail);
  }

  async openAuction(): Promise<DateAuctionSummary> {
    if (this.auctions.some((a) => a.host.id === MOCK_ME_ID && a.status === 'OPEN')) fail(409, "You're already being auctioned", 'ALREADY_HOSTING');
    const a: MockAuction = {
      id: nextId('auction'), host: ME, status: 'OPEN', opensAt: new Date().toISOString(), closesAt: hoursFromNow(24),
      winningBidId: null, bids: [], queue: [], requests: [],
    };
    this.auctions.unshift(a);
    return delay(this.summarize(a));
  }

  async placeBid(auctionId: string, text: string): Promise<PlaceBidResult> {
    const a = this.find(auctionId);
    if (a.status !== 'OPEN') fail(409, 'This auction has ended');
    if (a.host.id === MOCK_ME_ID) fail(400, "You can't bid on your own auction");
    if (a.bids.some((b) => b.bidder.id === MOCK_ME_ID) || a.queue.some((q) => q.user.id === MOCK_ME_ID)) fail(409, 'Already bid', 'ALREADY_BID');
    const createdAt = new Date().toISOString();
    if (a.bids.filter((b) => b.status === 'ACTIVE' && b.source === 'POOL').length < AUCTION_LIMITS.POOL_BID_CAP) {
      const bid: MockBid = { id: nextId('bid'), bidder: ME, text, source: 'POOL', status: 'ACTIVE', createdAt };
      a.bids.push(bid);
      return delay({ placement: 'BID', bid: { id: bid.id, text, source: bid.source, status: bid.status, createdAt } });
    }
    const entry: MockQueued = { id: nextId('queue'), user: ME, text, status: 'WAITING', createdAt };
    a.queue.push(entry);
    return delay({ placement: 'QUEUED', queue: { id: entry.id, position: a.queue.filter((q) => q.status === 'WAITING').length } });
  }

  async requestEntrance(): Promise<MyEntranceRequest> {
    return fail(400, "You don't need to ask — you can bid directly", 'ALREADY_ELIGIBLE');
  }

  async respondToEntrance(auctionId: string, requestId: string, action: 'accept' | 'deny'): Promise<MyEntranceRequest> {
    const a = this.hostOnly(auctionId);
    const r = a.requests.find((x) => x.id === requestId && x.status === 'PENDING') ?? fail(404, 'Request not found');
    if (action === 'accept' && this.seatsUsed(a) >= AUCTION_LIMITS.ENTRANCE_CAP) fail(409, 'Seats full', 'ENTRANCE_FULL');
    r.status = action === 'accept' ? 'ACCEPTED' : 'DENIED';
    return delay({ id: r.id, status: r.status, createdAt: r.createdAt });
  }

  async rejectBid(auctionId: string, bidId: string): Promise<RejectBidResult> {
    const a = this.hostOnly(auctionId);
    const bid = a.bids.find((b) => b.id === bidId && b.status === 'ACTIVE') ?? fail(409, 'That bid is no longer active');
    bid.status = 'REJECTED';
    if (bid.source === 'POOL') {
      const next = a.queue.find((q) => q.status === 'WAITING');
      if (!next) return delay({ rejectedId: bid.id, promoted: null, admitted: null });
      next.status = 'PROMOTED';
      const promoted: MockBid = { id: nextId('bid'), bidder: next.user, text: next.text, source: 'POOL', status: 'ACTIVE', createdAt: new Date().toISOString() };
      a.bids.push(promoted);
      return delay({ rejectedId: bid.id, promoted: { id: promoted.id, bidderId: next.user.id }, admitted: null });
    }
    const pending = a.requests.find((r) => r.status === 'PENDING');
    if (pending) pending.status = 'ACCEPTED';
    return delay({ rejectedId: bid.id, promoted: null, admitted: pending ? { requestId: pending.id, requesterId: pending.requester.id } : null });
  }

  async reportBid(auctionId: string, bidId: string): Promise<void> {
    const a = this.hostOnly(auctionId);
    if (!a.bids.some((b) => b.id === bidId)) fail(404, 'Bid not found');
    return delay(undefined);
  }

  async selectWinner(auctionId: string, bidId: string): Promise<SelectWinnerResult> {
    const a = this.hostOnly(auctionId);
    const winner = a.bids.find((b) => b.id === bidId && b.status === 'ACTIVE') ?? fail(409, 'That bid is no longer active');
    let notSelected = 0;
    for (const b of a.bids) {
      if (b === winner) b.status = 'WON';
      else if (b.status === 'ACTIVE') { b.status = 'REJECTED'; notSelected++; }
    }
    for (const q of a.queue) if (q.status === 'WAITING') q.status = 'EXPIRED';
    a.status = 'RESOLVED';
    a.winningBidId = winner.id;
    const matchId = nextId('match');
    const promptAt = hoursFromNow(72);
    this.confirmations.set(matchId, {
      id: nextId('confirmation'), matchId, status: 'PENDING', promptAt,
      windowClosesAt: new Date(new Date(promptAt).getTime() + 48 * 3600000).toISOString(), respondedByMe: false, myAnswer: null,
    });
    return delay({ auctionId: a.id, winningBidId: winner.id, matchId, notSelected });
  }

  // ── Date confirmation & accountability (no records in the mock: everyone is in good standing) ──
  private confirmations = new Map<string, DateConfirmationView>();

  async getAccountability(): Promise<AccountabilityDetails> {
    return delay({ tier: 'NONE', activeRecordCount: 0, earliestExpiresAt: null, decayDays: 60, records: [] });
  }

  async getDateConfirmation(matchId: string): Promise<DateConfirmationView | null> {
    return delay(this.confirmations.get(matchId) ?? null);
  }

  async respondToDateConfirmation(confirmationId: string, didItHappen: boolean): Promise<DateConfirmationView> {
    const c = [...this.confirmations.values()].find((x) => x.id === confirmationId) ?? fail(404, 'Date confirmation not found');
    if (c.respondedByMe) fail(409, "You've already answered", 'ALREADY_RESPONDED');
    Object.assign(c, { respondedByMe: true, myAnswer: didItHappen });
    return delay(c);
  }

  async disputeNoShow(): Promise<AccountabilityStatus> {
    return fail(404, 'Record not found');
  }
}
