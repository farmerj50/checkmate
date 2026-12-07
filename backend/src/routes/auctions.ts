/**
 * DAILY DATE AUCTION
 * A user opts in to be "auctioned" for a day. Others pitch date plans as bids
 * (no money, no gifts). The host rejects bids freely, and the system — never
 * the host — refills freed slots: the oldest queued pool bid is promoted, or
 * for entrance seats the oldest pending entrance request is admitted. Picking
 * a bid creates a normal dating Match.
 *
 * Visibility: spectators see only server-computed teasers. Full bid text goes
 * only to the host and to the bidder who wrote it.
 *
 * Every capacity decision (bid placement, queue promotion, seat admission,
 * selection, expiry) runs in a SERIALIZABLE transaction so concurrent requests
 * can't overfill slots or promote the same queue entry twice.
 *
 * Accountability: a won auction opens a DateConfirmation ("did your date
 * happen?"). Confirmed no-shows lower a user's tier (lib/accountability.ts),
 * which limits hosting and bidding here.
 */
import express, { type NextFunction, type Response } from 'express';
import { Prisma, type User } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { visibleUserWhere } from '../lib/access';
import { currentUser, HttpError, prismaCode, sendError as sendHttpError, serializable } from '../lib/http';
import {
  ACCOUNTABILITY_PATH, getAccountabilityTier, restrictionMessage, TIER_LIMITS, type AccountabilityTier,
} from '../lib/accountability';
import { createDateConfirmation, sweepDateConfirmations } from '../lib/dateConfirmations';
import { publicProfile, publicProfileSelect } from '../lib/profiles';
import { upsertMatch } from '../lib/matchCreation';
import { notifyNewMatch } from '../lib/notifications';
import { bidTeaser, isPoolEligible } from '../lib/auctions';

// ── Tunables ─────────────────────────────────────────────────────────────────
export const POOL_BID_CAP = 10;          // active bids from the normal eligible pool
export const ENTRANCE_CAP = 3;           // active bids admitted from outside the host's filters
export const MAX_ACTIVE_AUCTIONS = 25;   // PLACEHOLDER: app-wide open auctions at once
export const REENTRY_COOLDOWN_DAYS = 7;  // PLACEHOLDER: days after an auction ends before hosting again
export const AUCTION_DURATION_HOURS = 24;
export const TEASERS_PER_AUCTION = 3;
export const BID_TEXT_MIN = 10;
export const BID_TEXT_MAX = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

const router = express.Router();

// ── Helpers ──────────────────────────────────────────────────────────────────
const sendError = (res: Response, err: unknown, fallback: string) => sendHttpError(res, err, fallback, 'Auctions');

/** Hosting cooldown for this tier: REDUCED_CAPACITY waits longer than everyone else. */
function hostCooldownDays(tier: AccountabilityTier) {
  return TIER_LIMITS[tier].hostCooldownDays ?? REENTRY_COOLDOWN_DAYS;
}

function accountabilityError(tier: AccountabilityTier, action: 'host' | 'bid') {
  return new HttpError(403, {
    error: restrictionMessage(tier, action), code: 'ACCOUNTABILITY_RESTRICTED', tier, accountability: ACCOUNTABILITY_PATH,
  });
}

/** Active bids + waiting queue entries this user has across all open auctions (what the bid cap counts). */
function openCommitments(db: Prisma.TransactionClient, userId: string) {
  const open = { status: 'OPEN' as const };
  return Promise.all([
    db.auctionBid.count({ where: { bidderId: userId, status: 'ACTIVE', auction: open } }),
    db.auctionQueueEntry.count({ where: { userId, status: 'WAITING', auction: open } }),
  ]).then(([b, q]) => b + q);
}

/** Whether the tier's bid cap stops this user from placing one more bid. */
async function bidCapReached(db: Prisma.TransactionClient, userId: string, tier: AccountabilityTier) {
  const max = TIER_LIMITS[tier].maxActiveBids;
  if (max === null) return false;
  if (max === 0) return true;
  return (await openCommitments(db, userId)) >= max;
}

const HOST_INCLUDE = { host: { select: publicProfileSelect } } as const;

type AuctionWithHost = Prisma.DateAuctionGetPayload<{ include: typeof HOST_INCLUDE }>;

/**
 * Every transaction that can change an auction or its capacity takes the same
 * row lock first. PostgreSQL then orders those writes against winner selection
 * and expiry; SERIALIZABLE retries handle a transaction whose snapshot became
 * stale while it waited.
 */
async function lockAuction(tx: Prisma.TransactionClient, auctionId: string) {
  await tx.$queryRaw`SELECT "id" FROM "date_auctions" WHERE "id" = ${auctionId} FOR UPDATE`;
  return tx.dateAuction.findUnique({ where: { id: auctionId } });
}

function requireOpenAuction<T extends { status: string; closesAt: Date }>(auction: T | null, now = new Date()): T {
  if (!auction) throw new HttpError(404, { error: 'Auction not found' });
  if (auction.status !== 'OPEN' || auction.closesAt <= now) {
    throw new HttpError(409, { error: 'This auction has ended' });
  }
  return auction;
}

/** Public, spectator-safe view. Teasers are truncated here; full text never leaves the server. */
async function summarize(auctions: AuctionWithHost[]) {
  if (!auctions.length) return [];
  const bids = await prisma.auctionBid.findMany({
    where: { auctionId: { in: auctions.map((a) => a.id) }, status: 'ACTIVE' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, auctionId: true, text: true, source: true },
  });
  return auctions.map((a) => {
    const active = bids.filter((b) => b.auctionId === a.id);
    return {
      id: a.id,
      host: publicProfile(a.host),
      status: a.status,
      opensAt: a.opensAt.toISOString(),
      closesAt: a.closesAt.toISOString(),
      bidCount: active.length,
      teasers: a.status === 'OPEN'
        ? active.slice(0, TEASERS_PER_AUCTION).map((b) => ({ id: b.id, teaser: bidTeaser(b.text), source: b.source }))
        : [],
    };
  });
}

/** ENTRANCE seats in use: active ENTRANCE bids + accepted requesters who haven't bid yet (their seat is held). */
async function entranceSeatsUsed(db: Prisma.TransactionClient, auctionId: string) {
  const [activeEntrance, acceptedAwaiting] = await Promise.all([
    db.auctionBid.count({ where: { auctionId, status: 'ACTIVE', source: 'ENTRANCE' } }),
    db.auctionEntranceRequest.count({
      where: { auctionId, status: 'ACCEPTED', requester: { auctionBids: { none: { auctionId } } } },
    }),
  ]);
  return activeEntrance + acceptedAwaiting;
}

/** Admit the oldest pending entrance request if a seat is free. Returns the admitted request or null. */
async function admitNextEntrance(tx: Prisma.TransactionClient, auction: { id: string; hostId: string }) {
  if (await entranceSeatsUsed(tx, auction.id) >= ENTRANCE_CAP) return null;
  const next = await tx.auctionEntranceRequest.findFirst({
    where: { auctionId: auction.id, status: 'PENDING', requester: visibleUserWhere(auction.hostId) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!next) return null;
  const claimed = await tx.auctionEntranceRequest.updateMany({
    where: { id: next.id, status: 'PENDING' }, data: { status: 'ACCEPTED', resolvedAt: new Date() },
  });
  if (!claimed.count) return null;
  await tx.notification.create({
    data: { userId: next.requesterId, type: 'AUCTION_ENTRANCE_ACCEPTED', actorId: auction.hostId },
  });
  return next;
}

/**
 * End an OPEN auction. With `winningBidId` it resolves (Match + AUCTION_WON);
 * without, it expires. Either way every other active bidder gets a neutral
 * AUCTION_BID_NOT_SELECTED, and waiting queue entries expire.
 * Returns null if the auction was no longer OPEN (someone else closed it).
 */
async function closeAuction(auctionId: string, winningBidId?: string) {
  return serializable(async (tx) => {
    const auction = await lockAuction(tx, auctionId);
    if (!auction || auction.status !== 'OPEN') return null;
    const now = new Date();

    let winner: { bidderId: string } | null = null;
    if (winningBidId) {
      const won = await tx.auctionBid.updateMany({
        where: { id: winningBidId, auctionId, status: 'ACTIVE' }, data: { status: 'WON' },
      });
      if (!won.count) throw new HttpError(409, { error: 'That bid is no longer active' });
      winner = await tx.auctionBid.findUniqueOrThrow({ where: { id: winningBidId }, select: { bidderId: true } });
    }

    await tx.dateAuction.update({
      where: { id: auctionId },
      data: { status: winningBidId ? 'RESOLVED' : 'EXPIRED', endedAt: now, winningBidId: winningBidId ?? null },
    });

    const losers = await tx.auctionBid.findMany({
      where: { auctionId, status: 'ACTIVE' }, select: { id: true, bidderId: true },
    });
    if (losers.length) {
      await tx.auctionBid.updateMany({
        where: { id: { in: losers.map((l) => l.id) } }, data: { status: 'REJECTED', removedAt: now },
      });
      await tx.notification.createMany({
        data: losers.map((l) => ({ userId: l.bidderId, type: 'AUCTION_BID_NOT_SELECTED' as const, actorId: auction.hostId })),
      });
    }
    await tx.auctionQueueEntry.updateMany({ where: { auctionId, status: 'WAITING' }, data: { status: 'EXPIRED' } });

    let matchId: string | null = null;
    if (winner) {
      const match = await upsertMatch(auction.hostId, winner.bidderId, tx);
      matchId = match.id;
      // Same transaction as the match: a won auction always comes with a "did it happen?" check.
      await createDateConfirmation(tx, match.id, auctionId, now);
      await tx.notification.create({
        data: { userId: winner.bidderId, type: 'AUCTION_WON', actorId: auction.hostId, matchId },
      });
    }
    return { auction, winnerId: winner?.bidderId ?? null, matchId, notSelected: losers.length };
  });
}

/**
 * Expire-on-read: before any auctions request, close auctions whose 24h window
 * has passed. There's no scheduled-job mechanism in this repo, so expiry (and
 * its notifications) happens the next time anyone uses the auctions API.
 */
export async function sweepExpiredAuctions(now = new Date()) {
  const due = await prisma.dateAuction.findMany({
    where: { status: 'OPEN', closesAt: { lte: now } }, select: { id: true }, take: 50,
  });
  let expired = 0;
  for (const { id } of due) {
    if (await closeAuction(id)) expired++;
  }
  return expired;
}

router.use(authenticateToken);
router.use(async (_req, _res, next: NextFunction) => {
  try { await sweepExpiredAuctions(); } catch (err) { console.error('Auction expiry sweep failed:', err); }
  try { await sweepDateConfirmations(); } catch (err) { console.error('Date confirmation sweep failed:', err); }
  next();
});

/** Load an auction the viewer is allowed to see (host not blocked either way). */
async function visibleAuction(auctionId: string, viewerId: string) {
  const auction = await prisma.dateAuction.findFirst({
    where: { id: auctionId, host: visibleUserWhere(viewerId) },
    include: HOST_INCLUDE,
  });
  if (!auction) throw new HttpError(404, { error: 'Auction not found' });
  return auction;
}

async function hostOnly(auctionId: string, me: User) {
  const auction = await prisma.dateAuction.findUnique({ where: { id: auctionId } });
  if (!auction) throw new HttpError(404, { error: 'Auction not found' });
  if (auction.hostId !== me.id) throw new HttpError(403, { error: 'Only the host can do that' });
  if (auction.status !== 'OPEN') throw new HttpError(409, { error: 'This auction has ended' });
  return auction;
}

// ── POST / — opt in for today ────────────────────────────────────────────────
router.post('/', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    // Checked first, and with its own 403, so the user learns *why* (not a generic 409).
    const tier = await getAccountabilityTier(me.id);
    if (!TIER_LIMITS[tier].canHost) throw accountabilityError(tier, 'host');
    const auction = await serializable(async (tx) => {
      if (await tx.dateAuction.findFirst({ where: { hostId: me.id, status: 'OPEN' }, select: { id: true } })) {
        throw new HttpError(409, { error: 'You already have an auction running', code: 'ALREADY_HOSTING' });
      }
      const last = await tx.dateAuction.findFirst({
        where: { hostId: me.id, endedAt: { not: null } }, orderBy: { endedAt: 'desc' }, select: { endedAt: true },
      });
      const cooldownEndsAt = last?.endedAt ? new Date(last.endedAt.getTime() + hostCooldownDays(tier) * DAY_MS) : null;
      if (cooldownEndsAt && cooldownEndsAt > new Date()) {
        throw new HttpError(409, {
          error: 'You can host again soon', code: 'COOLDOWN', cooldownEndsAt: cooldownEndsAt.toISOString(),
          ...(tier !== 'NONE' && { tier, accountability: ACCOUNTABILITY_PATH }),
        });
      }
      if (await tx.dateAuction.count({ where: { status: 'OPEN' } }) >= MAX_ACTIVE_AUCTIONS) {
        throw new HttpError(409, { error: "Today's auction lineup is full. Try again later.", code: 'AUCTIONS_FULL' });
      }
      return tx.dateAuction.create({
        data: { hostId: me.id, closesAt: new Date(Date.now() + AUCTION_DURATION_HOURS * 60 * 60 * 1000) },
        include: HOST_INCLUDE,
      });
    });
    const [summary] = await summarize([auction]);
    res.status(201).json({ auction: summary });
  } catch (err) {
    sendError(res, err, 'Failed to open auction');
  }
});

// ── GET /active — spectator feed: every open auction, teasers only ───────────
router.get('/active', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const auctions = await prisma.dateAuction.findMany({
      where: { status: 'OPEN', host: visibleUserWhere(me.id) },
      orderBy: [{ closesAt: 'asc' }, { id: 'asc' }],
      take: MAX_ACTIVE_AUCTIONS,
      include: HOST_INCLUDE,
    });
    res.json({ auctions: await summarize(auctions) });
  } catch (err) {
    sendError(res, err, 'Failed to load auctions');
  }
});

// ── GET /me — my hosting state + auctions I'm taking part in ─────────────────
router.get('/me', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const [hosting, last, openCount, tier] = await Promise.all([
      prisma.dateAuction.findFirst({ where: { hostId: me.id, status: 'OPEN' }, include: HOST_INCLUDE }),
      prisma.dateAuction.findFirst({
        where: { hostId: me.id, endedAt: { not: null } }, orderBy: { endedAt: 'desc' }, select: { endedAt: true },
      }),
      prisma.dateAuction.count({ where: { status: 'OPEN' } }),
      getAccountabilityTier(me.id),
    ]);
    const cooldownEnd = last?.endedAt ? new Date(last.endedAt.getTime() + hostCooldownDays(tier) * DAY_MS) : null;
    const reason = hosting ? 'ALREADY_HOSTING'
      : !TIER_LIMITS[tier].canHost ? 'ACCOUNTABILITY'
      : cooldownEnd && cooldownEnd > new Date() ? 'COOLDOWN'
      : openCount >= MAX_ACTIVE_AUCTIONS ? 'AUCTIONS_FULL' : null;

    const open = { status: 'OPEN' as const, host: visibleUserWhere(me.id) };
    const [bids, queued, requests] = await Promise.all([
      prisma.auctionBid.findMany({ where: { bidderId: me.id, status: 'ACTIVE', auction: open }, select: { auctionId: true } }),
      prisma.auctionQueueEntry.findMany({ where: { userId: me.id, status: 'WAITING', auction: open }, select: { auctionId: true } }),
      prisma.auctionEntranceRequest.findMany({
        where: { requesterId: me.id, status: { in: ['PENDING', 'ACCEPTED'] }, auction: open },
        select: { auctionId: true, status: true },
      }),
    ]);
    const myStatus = new Map<string, string>();
    for (const r of requests) myStatus.set(r.auctionId, r.status === 'PENDING' ? 'ENTRANCE_PENDING' : 'ENTRANCE_ACCEPTED');
    for (const q of queued) myStatus.set(q.auctionId, 'QUEUED');
    for (const b of bids) myStatus.set(b.auctionId, 'BID_ACTIVE');
    const participatingAuctions = myStatus.size
      ? await prisma.dateAuction.findMany({ where: { id: { in: [...myStatus.keys()] } }, include: HOST_INCLUDE, orderBy: { closesAt: 'asc' } })
      : [];

    res.json({
      hosting: hosting ? (await summarize([hosting]))[0] : null,
      canOpen: !reason,
      blockedReason: reason,
      cooldownEndsAt: reason === 'COOLDOWN' ? cooldownEnd!.toISOString() : null,
      accountabilityTier: tier, // your own tier only
      participating: (await summarize(participatingAuctions)).map((a) => ({ auction: a, myStatus: myStatus.get(a.id)! })),
    });
  } catch (err) {
    sendError(res, err, 'Failed to load your auctions');
  }
});

// ── GET /:id — detail: public view + viewer state (+ full bids for the host) ─
router.get('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const auction = await visibleAuction(req.params.id, me.id);
    const isHost = auction.hostId === me.id;

    const [myBid, myQueue, myRequest] = await Promise.all([
      prisma.auctionBid.findUnique({
        where: { auctionId_bidderId: { auctionId: auction.id, bidderId: me.id } },
        select: { id: true, text: true, source: true, status: true, createdAt: true },
      }),
      prisma.auctionQueueEntry.findUnique({ where: { auctionId_userId: { auctionId: auction.id, userId: me.id } } }),
      prisma.auctionEntranceRequest.findUnique({
        where: { auctionId_requesterId: { auctionId: auction.id, requesterId: me.id } },
        select: { id: true, status: true, createdAt: true },
      }),
    ]);
    // Ended auctions stay visible only to the people who were in them.
    if (auction.status !== 'OPEN' && !isHost && !myBid && !myQueue && !myRequest) {
      throw new HttpError(404, { error: 'Auction not found' });
    }

    const host = await prisma.user.findUniqueOrThrow({ where: { id: auction.hostId } });
    const eligible = !isHost && isPoolEligible(host, me);
    const open = auction.status === 'OPEN';
    const [activePool, seatsUsed, queueAhead] = await Promise.all([
      prisma.auctionBid.count({ where: { auctionId: auction.id, status: 'ACTIVE', source: 'POOL' } }),
      entranceSeatsUsed(prisma, auction.id),
      myQueue?.status === 'WAITING'
        ? prisma.auctionQueueEntry.count({
            where: { auctionId: auction.id, status: 'WAITING', OR: [
              { createdAt: { lt: myQueue.createdAt } }, { createdAt: myQueue.createdAt, id: { lt: myQueue.id } },
            ] },
          })
        : Promise.resolve(0),
    ]);
    const participating = !!myBid || !!myQueue;
    const tier = isHost ? 'NONE' : await getAccountabilityTier(me.id);
    const bidRestricted = !isHost && !participating && open && await bidCapReached(prisma, me.id, tier);

    const [summary] = await summarize([auction]);
    const body: Record<string, unknown> = {
      auction: summary,
      viewer: {
        role: isHost ? 'HOST' : (participating || myRequest) ? 'PARTICIPANT' : 'SPECTATOR',
        eligibility: isHost ? 'HOST' : eligible ? 'POOL' : 'ENTRANCE_REQUIRED',
        bid: myBid ? { ...myBid, createdAt: myBid.createdAt.toISOString() } : null,
        queue: myQueue ? { status: myQueue.status, position: myQueue.status === 'WAITING' ? queueAhead + 1 : null, text: myQueue.text } : null,
        entranceRequest: myRequest ? { ...myRequest, createdAt: myRequest.createdAt.toISOString() } : null,
        poolFull: activePool >= POOL_BID_CAP,
        entranceSeatsFull: seatsUsed >= ENTRANCE_CAP,
        canBid: open && !isHost && !participating && !bidRestricted && (myRequest?.status === 'ACCEPTED' || (eligible && !myRequest)),
        canRequestEntrance: open && !isHost && !eligible && !participating && !myRequest && TIER_LIMITS[tier].maxActiveBids !== 0,
        // Your own restriction only: true when your accountability tier is what's stopping you from bidding here.
        bidRestricted,
      },
    };

    if (isHost) {
      const [bids, requests, queueCount] = await Promise.all([
        prisma.auctionBid.findMany({
          where: { auctionId: auction.id, status: { in: ['ACTIVE', 'WON'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { bidder: { select: publicProfileSelect } },
        }),
        prisma.auctionEntranceRequest.findMany({
          where: { auctionId: auction.id, OR: [
            { status: 'PENDING' },
            { status: 'ACCEPTED', requester: { auctionBids: { none: { auctionId: auction.id } } } },
          ] },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { requester: { select: publicProfileSelect } },
        }),
        prisma.auctionQueueEntry.count({ where: { auctionId: auction.id, status: 'WAITING' } }),
      ]);
      body.host = {
        bids: bids.map((b) => ({
          id: b.id, bidderId: b.bidderId, bidder: publicProfile(b.bidder), text: b.text,
          source: b.source, status: b.status, createdAt: b.createdAt.toISOString(),
        })),
        entranceRequests: requests.map((r) => ({
          id: r.id, requester: publicProfile(r.requester), status: r.status, createdAt: r.createdAt.toISOString(),
        })),
        queueCount,
        poolActive: activePool,
        entranceSeatsUsed: seatsUsed,
        winningBidId: auction.winningBidId,
      };
    }
    res.json(body);
  } catch (err) {
    sendError(res, err, 'Failed to load auction');
  }
});

// ── POST /:id/bids — place a bid (pool, queue, or admitted entrance) ─────────
router.post('/:id/bids', async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ text: z.string().trim().min(BID_TEXT_MIN).max(BID_TEXT_MAX) }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: `Describe your date plan in ${BID_TEXT_MIN}–${BID_TEXT_MAX} characters` });
  }
  const { text } = parsed.data;
  try {
    const me = await currentUser(req);
    const auction = await visibleAuction(req.params.id, me.id);
    if (auction.status !== 'OPEN' || auction.closesAt <= new Date()) throw new HttpError(409, { error: 'This auction has ended' });
    if (auction.hostId === me.id) throw new HttpError(400, { error: "You can't bid on your own auction" });
    const host = await prisma.user.findUniqueOrThrow({ where: { id: auction.hostId } });
    const eligible = isPoolEligible(host, me);
    const tier = await getAccountabilityTier(me.id);

    const result = await serializable(async (tx) => {
      requireOpenAuction(await lockAuction(tx, auction.id));
      const [bid, queued, request] = await Promise.all([
        tx.auctionBid.findUnique({ where: { auctionId_bidderId: { auctionId: auction.id, bidderId: me.id } }, select: { id: true } }),
        tx.auctionQueueEntry.findUnique({ where: { auctionId_userId: { auctionId: auction.id, userId: me.id } }, select: { id: true } }),
        tx.auctionEntranceRequest.findUnique({ where: { auctionId_requesterId: { auctionId: auction.id, requesterId: me.id } } }),
      ]);
      if (bid || queued) throw new HttpError(409, { error: "You've already bid on this auction", code: 'ALREADY_BID' });
      // Before eligibility, and inside the transaction so two simultaneous bids on
      // different auctions can't both slip under a one-bid cap.
      if (await bidCapReached(tx, me.id, tier)) throw accountabilityError(tier, 'bid');

      if (request?.status === 'ACCEPTED') {
        const active = await tx.auctionBid.count({ where: { auctionId: auction.id, status: 'ACTIVE', source: 'ENTRANCE' } });
        if (active >= ENTRANCE_CAP) throw new HttpError(409, { error: 'All entrance seats are taken', code: 'ENTRANCE_FULL' });
        const created = await tx.auctionBid.create({ data: { auctionId: auction.id, bidderId: me.id, text, source: 'ENTRANCE' } });
        return { placement: 'BID' as const, bid: created };
      }
      if (!eligible) {
        throw new HttpError(403, {
          error: "You're outside this person's match filters. Ask to join instead.", code: 'ENTRANCE_REQUIRED',
        });
      }
      const activePool = await tx.auctionBid.count({ where: { auctionId: auction.id, status: 'ACTIVE', source: 'POOL' } });
      if (activePool < POOL_BID_CAP) {
        const created = await tx.auctionBid.create({ data: { auctionId: auction.id, bidderId: me.id, text, source: 'POOL' } });
        return { placement: 'BID' as const, bid: created };
      }
      const entry = await tx.auctionQueueEntry.create({ data: { auctionId: auction.id, userId: me.id, text } });
      const position = await tx.auctionQueueEntry.count({ where: { auctionId: auction.id, status: 'WAITING' } });
      return { placement: 'QUEUED' as const, queue: { id: entry.id, position } };
    });

    if (result.placement === 'BID') {
      const { bid } = result;
      return res.status(201).json({
        placement: 'BID',
        bid: { id: bid.id, text: bid.text, source: bid.source, status: bid.status, createdAt: bid.createdAt.toISOString() },
      });
    }
    res.status(201).json({ placement: 'QUEUED', queue: result.queue });
  } catch (err) {
    sendError(res, err, 'Failed to place bid');
  }
});

// ── POST /:id/entrance-requests — "let me in" from outside the host's filters ─
router.post('/:id/entrance-requests', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const auction = await visibleAuction(req.params.id, me.id);
    if (auction.status !== 'OPEN') throw new HttpError(409, { error: 'This auction has ended' });
    if (auction.hostId === me.id) throw new HttpError(400, { error: "You can't request to join your own auction" });
    const tier = await getAccountabilityTier(me.id);
    if (TIER_LIMITS[tier].maxActiveBids === 0) throw accountabilityError(tier, 'bid');
    const host = await prisma.user.findUniqueOrThrow({ where: { id: auction.hostId } });
    if (isPoolEligible(host, me)) throw new HttpError(400, { error: 'You can bid directly', code: 'ALREADY_ELIGIBLE' });

    const request = await serializable(async (tx) => {
      requireOpenAuction(await lockAuction(tx, auction.id));
      return tx.auctionEntranceRequest.create({
        data: { auctionId: auction.id, requesterId: me.id },
        select: { id: true, status: true, createdAt: true },
      });
    });
    await prisma.notification.create({
      data: { userId: auction.hostId, type: 'AUCTION_ENTRANCE_REQUEST', actorId: me.id },
    }).catch(() => null);
    res.status(201).json({ entranceRequest: { ...request, createdAt: request.createdAt.toISOString() } });
  } catch (err) {
    if (prismaCode(err) === 'P2002') return res.status(409).json({ error: "You've already asked to join", code: 'ALREADY_REQUESTED' });
    sendError(res, err, 'Failed to request entrance');
  }
});

// ── PATCH /:id/entrance-requests/:requestId — host accepts or denies ─────────
router.patch('/:id/entrance-requests/:requestId', async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ action: z.enum(['accept', 'deny']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const me = await currentUser(req);
    const auction = await hostOnly(req.params.id, me);
    const updated = await serializable(async (tx) => {
      const current = requireOpenAuction(await lockAuction(tx, auction.id));
      if (current.hostId !== me.id) throw new HttpError(403, { error: 'Only the host can do that' });
      const request = await tx.auctionEntranceRequest.findFirst({
        where: { id: req.params.requestId, auctionId: auction.id },
      });
      if (!request) throw new HttpError(404, { error: 'Request not found' });
      if (request.status !== 'PENDING') throw new HttpError(409, { error: 'Request already handled' });
      if (parsed.data.action === 'accept' && await entranceSeatsUsed(tx, auction.id) >= ENTRANCE_CAP) {
        throw new HttpError(409, { error: 'All entrance seats are taken. Reject an entrance bid first.', code: 'ENTRANCE_FULL' });
      }
      const status = parsed.data.action === 'accept' ? 'ACCEPTED' as const : 'DENIED' as const;
      const result = await tx.auctionEntranceRequest.update({
        where: { id: request.id }, data: { status, resolvedAt: new Date() },
        select: { id: true, status: true, createdAt: true },
      });
      if (status === 'ACCEPTED') {
        await tx.notification.create({
          data: { userId: request.requesterId, type: 'AUCTION_ENTRANCE_ACCEPTED', actorId: auction.hostId },
        });
      }
      return result;
    });
    res.json({ entranceRequest: { ...updated, createdAt: updated.createdAt.toISOString() } });
  } catch (err) {
    sendError(res, err, 'Failed to update request');
  }
});

// ── DELETE /:id/bids/:bidId — host rejects; the system backfills ─────────────
router.delete('/:id/bids/:bidId', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const auction = await hostOnly(req.params.id, me);
    const result = await serializable(async (tx) => {
      const current = requireOpenAuction(await lockAuction(tx, auction.id));
      if (current.hostId !== me.id) throw new HttpError(403, { error: 'Only the host can do that' });
      const bid = await tx.auctionBid.findFirst({ where: { id: req.params.bidId, auctionId: auction.id } });
      if (!bid) throw new HttpError(404, { error: 'Bid not found' });
      const rejected = await tx.auctionBid.updateMany({
        where: { id: bid.id, status: 'ACTIVE' }, data: { status: 'REJECTED', removedAt: new Date() },
      });
      if (!rejected.count) throw new HttpError(409, { error: 'That bid is no longer active' });

      if (bid.source === 'POOL') {
        // FIFO: oldest waiting entry whose author is still visible to the host.
        const next = await tx.auctionQueueEntry.findFirst({
          where: { auctionId: auction.id, status: 'WAITING', user: visibleUserWhere(auction.hostId) },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        if (!next) return { rejectedId: bid.id, promoted: null, admitted: null };
        const claimed = await tx.auctionQueueEntry.updateMany({
          where: { id: next.id, status: 'WAITING' }, data: { status: 'PROMOTED', promotedAt: new Date() },
        });
        if (!claimed.count) throw new HttpError(409, { error: 'Busy, try again' });
        const promoted = await tx.auctionBid.create({
          data: { auctionId: auction.id, bidderId: next.userId, text: next.text, source: 'POOL' },
        });
        return { rejectedId: bid.id, promoted: { id: promoted.id, bidderId: promoted.bidderId }, admitted: null };
      }
      const admitted = await admitNextEntrance(tx, auction);
      return { rejectedId: bid.id, promoted: null, admitted: admitted ? { requestId: admitted.id, requesterId: admitted.requesterId } : null };
    });
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Failed to reject bid');
  }
});

// ── POST /:id/bids/:bidId/report — host reports a bid (e.g. offering money/gifts) ─
router.post('/:id/bids/:bidId/report', async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ description: z.string().trim().max(500).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const me = await currentUser(req);
    const auction = await prisma.dateAuction.findUnique({ where: { id: req.params.id } });
    if (!auction) throw new HttpError(404, { error: 'Auction not found' });
    if (auction.hostId !== me.id) throw new HttpError(403, { error: 'Only the host can report bids' });
    const bid = await prisma.auctionBid.findFirst({ where: { id: req.params.bidId, auctionId: auction.id } });
    if (!bid) throw new HttpError(404, { error: 'Bid not found' });
    const note = parsed.data.description ? `\nHost note: ${parsed.data.description}` : '';
    const report = await prisma.report.create({
      data: {
        reporterId: me.id, reportedId: bid.bidderId, reason: 'MONEY_OR_GIFT_OFFER',
        description: `Date auction ${auction.id}, bid ${bid.id}: "${bid.text}"${note}`.slice(0, 1000),
      },
      select: { id: true },
    });
    res.status(201).json({ report });
  } catch (err) {
    sendError(res, err, 'Failed to report bid');
  }
});

// ── POST /:id/select/:bidId — host picks the winner ──────────────────────────
router.post('/:id/select/:bidId', async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const auction = await hostOnly(req.params.id, me);
    const bid = await prisma.auctionBid.findFirst({
      where: { id: req.params.bidId, auctionId: auction.id, status: 'ACTIVE' },
      select: { id: true, bidderId: true },
    });
    if (!bid) throw new HttpError(409, { error: 'That bid is no longer active' });
    if (!await prisma.user.findFirst({ where: { id: bid.bidderId, ...visibleUserWhere(me.id) }, select: { id: true } })) {
      throw new HttpError(409, { error: "This person isn't available anymore" });
    }
    const closed = await closeAuction(auction.id, bid.id);
    if (!closed) throw new HttpError(409, { error: 'This auction has ended' });
    notifyNewMatch(bid.bidderId, me.firstName).catch(() => {});
    res.json({ auctionId: auction.id, winningBidId: bid.id, matchId: closed.matchId, notSelected: closed.notSelected });
  } catch (err) {
    sendError(res, err, 'Failed to select bid');
  }
});

export default router;
