import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/server';
import { prisma } from '../src/lib/prisma';
import { ENTRANCE_CAP, MAX_ACTIVE_AUCTIONS, POOL_BID_CAP } from '../src/routes/auctions';

/**
 * DB-backed: capacity, FIFO backfill and race-safety live in SERIALIZABLE
 * transactions, so these run against a real (disposable) Postgres.
 */
const PREFIX = 'demo_auct_';
const token = (name: string) => `${PREFIX}${name}`;
const auth = (name: string) => ({ Authorization: `Bearer ${token(name)}` });
const ids: Record<string, string> = {};

async function cleanup() {
  await prisma.user.deleteMany({ where: { firebaseUid: { startsWith: PREFIX } } });
}

async function makeUsers(names: string[], dob: Date, extra: Record<string, unknown> = {}) {
  await prisma.user.createMany({
    data: names.map((n) => ({
      firebaseUid: token(n), email: `${n}@auction.test`, firstName: n, lastName: 'Test',
      dateOfBirth: dob, gender: 'OTHER' as const, location: 'Testville',
      profilePictures: [], profileVideos: [], lookingFor: 'FRIENDSHIP' as const, ...extra,
    })),
  });
  const rows = await prisma.user.findMany({ where: { firebaseUid: { in: names.map(token) } }, select: { id: true, firebaseUid: true } });
  for (const r of rows) ids[r.firebaseUid.slice(PREFIX.length)] = r.id;
}

const POOL = Array.from({ length: 14 }, (_, i) => `pool${i + 1}`);      // eligible (age 36)
const OUTSIDERS = Array.from({ length: 5 }, (_, i) => `out${i + 1}`);    // ineligible (age 56)
const plan = (who: string) => `${who}: picnic at the botanical garden, then tacos at the night market`;

async function openAuction() {
  const res = await request(app).post('/api/auctions').set(auth('host'));
  expect(res.status).toBe(201);
  return res.body.auction.id as string;
}
async function bid(auctionId: string, who: string, text = plan(who)) {
  return request(app).post(`/api/auctions/${auctionId}/bids`).set(auth(who)).send({ text });
}
/** Make sure POOL[0..n) all hold pool bids, skipping anyone who already bid. */
async function fillPool(auctionId: string, n = POOL_BID_CAP) {
  const existing = await prisma.auctionBid.findMany({ where: { auctionId }, select: { bidderId: true } });
  const done = new Set(existing.map((b) => b.bidderId));
  for (const who of POOL.slice(0, n)) {
    if (done.has(ids[who])) continue;
    expect((await bid(auctionId, who)).body.placement).toBe('BID');
  }
}

/** Hold the auction row lock, start a conflicting HTTP write, then commit closure first. */
async function closeBeforeWrite<T>(auctionId: string, write: () => Promise<T>) {
  let release!: () => void;
  let locked!: () => void;
  const waitForRelease = new Promise<void>((resolve) => { release = resolve; });
  const waitForLock = new Promise<void>((resolve) => { locked = resolve; });
  const closing = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "date_auctions" WHERE "id" = ${auctionId} FOR UPDATE`;
    locked();
    await waitForRelease;
    const now = new Date();
    await tx.dateAuction.update({ where: { id: auctionId }, data: { status: 'EXPIRED', endedAt: now } });
    await tx.auctionBid.updateMany({ where: { auctionId, status: 'ACTIVE' }, data: { status: 'REJECTED', removedAt: now } });
    await tx.auctionQueueEntry.updateMany({ where: { auctionId, status: 'WAITING' }, data: { status: 'EXPIRED' } });
  });
  await waitForLock;
  const result = write();
  await new Promise((resolve) => setTimeout(resolve, 50));
  release();
  await closing;
  return result;
}

describe('Date auctions (e2e)', () => {
  beforeEach(async () => {
    await cleanup();
    await makeUsers(['host'], new Date(Date.UTC(1990, 0, 1)), { ageRangeMin: 21, ageRangeMax: 45 });
    await makeUsers(['spectator', ...POOL], new Date(Date.UTC(1990, 5, 1)));
    await makeUsers(OUTSIDERS, new Date(Date.UTC(1970, 5, 1)));
  });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  describe('opting in', () => {
    it('allows one open auction per host', async () => {
      await openAuction();
      const again = await request(app).post('/api/auctions').set(auth('host'));
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_HOSTING');
    });

    it('enforces the re-entry cooldown after an auction ends', async () => {
      const id = await openAuction();
      await prisma.dateAuction.update({ where: { id }, data: { status: 'EXPIRED', endedAt: new Date() } });
      const res = await request(app).post('/api/auctions').set(auth('host'));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('COOLDOWN');
      await prisma.dateAuction.update({ where: { id }, data: { endedAt: new Date(Date.now() - 8 * 86400000) } });
      expect((await request(app).post('/api/auctions').set(auth('host'))).status).toBe(201);
    });

    it('caps the number of open auctions app-wide', async () => {
      const preexisting = await prisma.dateAuction.count({ where: { status: 'OPEN' } });
      const hosts = Array.from({ length: Math.max(0, MAX_ACTIVE_AUCTIONS - preexisting) }, (_, i) => `cap${i}`);
      await makeUsers(hosts, new Date(Date.UTC(1990, 0, 1)));
      await prisma.dateAuction.createMany({
        data: hosts.map((h) => ({ hostId: ids[h], closesAt: new Date(Date.now() + 3600000) })),
      });
      const res = await request(app).post('/api/auctions').set(auth('host'));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AUCTIONS_FULL');
    });
  });

  describe('bidding', () => {
    it('places pool bids up to the cap, then queues in arrival order', async () => {
      const id = await openAuction();
      await fillPool(id);
      const q1 = await bid(id, POOL[10]);
      const q2 = await bid(id, POOL[11]);
      expect(q1.status).toBe(201);
      expect(q1.body).toMatchObject({ placement: 'QUEUED', queue: { position: 1 } });
      expect(q2.body).toMatchObject({ placement: 'QUEUED', queue: { position: 2 } });
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE', source: 'POOL' } })).toBe(POOL_BID_CAP);
    });

    it("won't let anyone bid twice (placed or queued)", async () => {
      const id = await openAuction();
      expect((await bid(id, 'pool1')).status).toBe(201);
      const again = await bid(id, 'pool1');
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_BID');
      await fillPool(id);
      expect((await bid(id, POOL[10])).body.placement).toBe('QUEUED');
      expect((await bid(id, POOL[10])).status).toBe(409);
    });

    it('rejects too-short bids and bids on your own auction', async () => {
      const id = await openAuction();
      expect((await bid(id, 'pool1', 'hi')).status).toBe(400);
      expect((await bid(id, 'host')).status).toBe(400);
    });

    it('sends ineligible users to the entrance path', async () => {
      const id = await openAuction();
      const res = await bid(id, 'out1');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ENTRANCE_REQUIRED');
      const ask = await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth('out1'));
      expect(ask.status).toBe(201);
      expect((await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth('out1'))).status).toBe(409);
      expect((await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth('pool1'))).body.code).toBe('ALREADY_ELIGIBLE');
      const n = await prisma.notification.findFirst({ where: { userId: ids.host, type: 'AUCTION_ENTRANCE_REQUEST' } });
      expect(n?.actorId).toBe(ids.out1);
    });

    it('fills only one pool slot when two people race for the last one', async () => {
      const id = await openAuction();
      await fillPool(id, POOL_BID_CAP - 1);
      const [a, b] = await Promise.all([bid(id, POOL[10]), bid(id, POOL[11])]);
      expect([a.body.placement, b.body.placement].sort()).toEqual(['BID', 'QUEUED']);
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE', source: 'POOL' } })).toBe(POOL_BID_CAP);
    });

    it('does not place a bid when auction closure wins the row-lock race', async () => {
      const id = await openAuction();
      const res = await closeBeforeWrite(id, () => bid(id, 'pool1'));
      expect(res.status).toBe(409);
      expect(await prisma.auctionBid.count({ where: { auctionId: id, bidderId: ids.pool1 } })).toBe(0);
    });
  });

  describe('entrance seats and the 13-bid ceiling', () => {
    it('admits at most ENTRANCE_CAP outsiders, for a hard ceiling of 13 active bids', async () => {
      const id = await openAuction();
      await fillPool(id);
      const reqIds: string[] = [];
      for (const who of OUTSIDERS.slice(0, 4)) {
        reqIds.push((await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth(who))).body.entranceRequest.id);
      }
      for (const rid of reqIds.slice(0, ENTRANCE_CAP)) {
        const ok = await request(app).patch(`/api/auctions/${id}/entrance-requests/${rid}`).set(auth('host')).send({ action: 'accept' });
        expect(ok.status).toBe(200);
      }
      // Seats are held for accepted people even before they bid.
      const fourth = await request(app).patch(`/api/auctions/${id}/entrance-requests/${reqIds[3]}`).set(auth('host')).send({ action: 'accept' });
      expect(fourth.status).toBe(409);
      expect(fourth.body.code).toBe('ENTRANCE_FULL');
      expect(await prisma.notification.count({ where: { type: 'AUCTION_ENTRANCE_ACCEPTED', userId: { in: OUTSIDERS.slice(0, 3).map((o) => ids[o]) } } })).toBe(3);

      for (const who of OUTSIDERS.slice(0, ENTRANCE_CAP)) {
        const res = await bid(id, who);
        expect(res.status).toBe(201);
        expect(res.body.bid.source).toBe('ENTRANCE');
      }
      expect((await bid(id, 'out4')).status).toBe(403); // still pending, never admitted
      expect((await bid(id, POOL[10])).body.placement).toBe('QUEUED');
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE' } })).toBe(POOL_BID_CAP + ENTRANCE_CAP);
      expect(POOL_BID_CAP + ENTRANCE_CAP).toBe(13);
    });

    it('does not accept or deny entrance requests after concurrent closure', async () => {
      const id = await openAuction();
      const requests = [];
      for (const who of ['out1', 'out2']) {
        requests.push((await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth(who))).body.entranceRequest.id);
      }
      const results = await closeBeforeWrite(id, () => Promise.all([
        request(app).patch(`/api/auctions/${id}/entrance-requests/${requests[0]}`).set(auth('host')).send({ action: 'accept' }),
        request(app).patch(`/api/auctions/${id}/entrance-requests/${requests[1]}`).set(auth('host')).send({ action: 'deny' }),
      ]));
      expect(results.map((r) => r.status)).toEqual([409, 409]);
      expect(await prisma.auctionEntranceRequest.count({ where: { id: { in: requests }, status: 'PENDING' } })).toBe(2);
    });
  });

  describe('rejection and backfill', () => {
    it('promotes the OLDEST queued entry when a pool bid is rejected', async () => {
      const id = await openAuction();
      await fillPool(id);
      await bid(id, POOL[10]);
      await bid(id, POOL[11]);
      const victim = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.pool3 } });
      const res = await request(app).delete(`/api/auctions/${id}/bids/${victim.id}`).set(auth('host'));
      expect(res.status).toBe(200);
      expect(res.body.promoted.bidderId).toBe(ids[POOL[10]]);
      const promoted = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids[POOL[10]] } });
      expect(promoted).toMatchObject({ status: 'ACTIVE', source: 'POOL', text: plan(POOL[10]) });
      const still = await prisma.auctionQueueEntry.findFirstOrThrow({ where: { auctionId: id, userId: ids[POOL[11]] } });
      expect(still.status).toBe('WAITING');
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE', source: 'POOL' } })).toBe(POOL_BID_CAP);
    });

    it('does not promote a queued bidder when closure wins the row-lock race', async () => {
      const id = await openAuction();
      await fillPool(id);
      await bid(id, POOL[10]);
      const victim = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.pool1 } });
      const res = await closeBeforeWrite(id, () => request(app).delete(`/api/auctions/${id}/bids/${victim.id}`).set(auth('host')));
      expect(res.status).toBe(409);
      expect(await prisma.auctionBid.count({ where: { auctionId: id, bidderId: ids[POOL[10]] } })).toBe(0);
    });

    it('leaves the slot open when nobody is queued', async () => {
      const id = await openAuction();
      await fillPool(id, 3);
      const victim = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.pool1 } });
      const res = await request(app).delete(`/api/auctions/${id}/bids/${victim.id}`).set(auth('host'));
      expect(res.body).toMatchObject({ promoted: null, admitted: null });
    });

    it('never double-promotes one queue entry under simultaneous rejections', async () => {
      const id = await openAuction();
      await fillPool(id);
      await bid(id, POOL[10]); // the only queued entry
      const victims = await prisma.auctionBid.findMany({ where: { auctionId: id, bidderId: { in: [ids.pool1, ids.pool2] } } });
      const results = await Promise.all(victims.map((v) => request(app).delete(`/api/auctions/${id}/bids/${v.id}`).set(auth('host'))));
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(results.filter((r) => r.body.promoted).length).toBe(1);
      expect(await prisma.auctionBid.count({ where: { auctionId: id, bidderId: ids[POOL[10]] } })).toBe(1);
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE', source: 'POOL' } })).toBe(POOL_BID_CAP - 1);
    });

    it('rejecting the same bid twice at once only succeeds once', async () => {
      const id = await openAuction();
      await fillPool(id);
      await bid(id, POOL[10]);
      await bid(id, POOL[11]);
      const victim = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.pool1 } });
      const results = await Promise.all([1, 2].map(() => request(app).delete(`/api/auctions/${id}/bids/${victim.id}`).set(auth('host'))));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await prisma.auctionQueueEntry.count({ where: { auctionId: id, status: 'PROMOTED' } })).toBe(1);
    });

    it('auto-admits the oldest pending entrance request when an entrance bid is rejected', async () => {
      const id = await openAuction();
      const reqIds: Record<string, string> = {};
      for (const who of OUTSIDERS) {
        reqIds[who] = (await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth(who))).body.entranceRequest.id;
      }
      for (const who of OUTSIDERS.slice(0, 3)) {
        await request(app).patch(`/api/auctions/${id}/entrance-requests/${reqIds[who]}`).set(auth('host')).send({ action: 'accept' });
        await bid(id, who);
      }
      const victim = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.out2 } });
      const res = await request(app).delete(`/api/auctions/${id}/bids/${victim.id}`).set(auth('host'));
      expect(res.body.admitted.requesterId).toBe(ids.out4); // out4 asked before out5
      expect((await prisma.auctionEntranceRequest.findUniqueOrThrow({ where: { id: reqIds.out4 } })).status).toBe('ACCEPTED');
      expect((await prisma.auctionEntranceRequest.findUniqueOrThrow({ where: { id: reqIds.out5 } })).status).toBe('PENDING');
      expect(await prisma.notification.count({ where: { userId: ids.out4, type: 'AUCTION_ENTRANCE_ACCEPTED' } })).toBe(1);
      expect((await bid(id, 'out4')).body.bid.source).toBe('ENTRANCE');
    });
  });

  describe('host-only actions', () => {
    it('refuses reject / select / accept-entrance / report from anyone but the host', async () => {
      const id = await openAuction();
      await bid(id, 'pool1');
      const rid = (await request(app).post(`/api/auctions/${id}/entrance-requests`).set(auth('out1'))).body.entranceRequest.id;
      const b = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id } });
      for (const who of ['pool1', 'spectator']) {
        expect((await request(app).delete(`/api/auctions/${id}/bids/${b.id}`).set(auth(who))).status).toBe(403);
        expect((await request(app).post(`/api/auctions/${id}/select/${b.id}`).set(auth(who))).status).toBe(403);
        expect((await request(app).patch(`/api/auctions/${id}/entrance-requests/${rid}`).set(auth(who)).send({ action: 'accept' })).status).toBe(403);
        expect((await request(app).post(`/api/auctions/${id}/bids/${b.id}/report`).set(auth(who)).send({})).status).toBe(403);
      }
      expect((await prisma.auctionBid.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('ACTIVE');
    });

    it('lets the host report a bid with the money/gift reason', async () => {
      const id = await openAuction();
      await bid(id, 'pool1', 'I will pay you $200 to go to dinner with me');
      const b = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id } });
      const res = await request(app).post(`/api/auctions/${id}/bids/${b.id}/report`).set(auth('host')).send({ description: 'offering cash' });
      expect(res.status).toBe(201);
      const report = await prisma.report.findUniqueOrThrow({ where: { id: res.body.report.id } });
      expect(report).toMatchObject({ reporterId: ids.host, reportedId: ids.pool1, reason: 'MONEY_OR_GIFT_OFFER' });
    });
  });

  describe('visibility', () => {
    const secret = 'Sunset kayak tour, then I cook you my grandmother\'s secret lasagna recipe';

    it('never sends full bid text to spectators or other bidders', async () => {
      const id = await openAuction();
      await bid(id, 'pool1', secret);
      await bid(id, 'pool2');
      for (const who of ['spectator', 'pool2', 'out1']) {
        const list = await request(app).get('/api/auctions/active').set(auth(who));
        const detail = await request(app).get(`/api/auctions/${id}`).set(auth(who));
        for (const body of [list.body, detail.body]) {
          const json = JSON.stringify(body);
          expect(json).not.toContain('secret lasagna');
          expect(json).not.toContain(ids.pool1); // bidder identity isn't exposed either
        }
        expect(detail.body.host).toBeUndefined();
        const teaser = detail.body.auction.teasers.find((t: { teaser: string }) => t.teaser.startsWith('Sunset kayak'));
        expect(teaser.teaser.length).toBeLessThanOrEqual(41);
        expect(teaser.teaser.endsWith('…')).toBe(true);
      }
    });

    it('shows the bidder their own full text and the host everything', async () => {
      const id = await openAuction();
      await bid(id, 'pool1', secret);
      const mine = await request(app).get(`/api/auctions/${id}`).set(auth('pool1'));
      expect(mine.body.viewer.bid.text).toBe(secret);
      const host = await request(app).get(`/api/auctions/${id}`).set(auth('host'));
      expect(host.body.host.bids[0]).toMatchObject({ text: secret, bidderId: ids.pool1, source: 'POOL' });
    });

    it('reports eligibility and capacity state to the viewer', async () => {
      const id = await openAuction();
      const eligible = (await request(app).get(`/api/auctions/${id}`).set(auth('pool1'))).body.viewer;
      expect(eligible).toMatchObject({ role: 'SPECTATOR', eligibility: 'POOL', canBid: true, canRequestEntrance: false });
      const outsider = (await request(app).get(`/api/auctions/${id}`).set(auth('out1'))).body.viewer;
      expect(outsider).toMatchObject({ eligibility: 'ENTRANCE_REQUIRED', canBid: false, canRequestEntrance: true });
    });
  });

  describe('selecting a winner', () => {
    it('creates a match, notifies everyone, and reveals nothing to losers', async () => {
      const id = await openAuction();
      await fillPool(id, 4);
      await bid(id, 'out1').catch(() => null);
      const winner = await prisma.auctionBid.findFirstOrThrow({ where: { auctionId: id, bidderId: ids.pool2 } });
      await fillPool(id); // pool5..pool10
      await bid(id, POOL[10]); // queued

      const res = await request(app).post(`/api/auctions/${id}/select/${winner.id}`).set(auth('host'));
      expect(res.status).toBe(200);
      const [u1, u2] = [ids.host, ids.pool2].sort();
      const match = await prisma.match.findUniqueOrThrow({ where: { user1Id_user2Id: { user1Id: u1, user2Id: u2 } } });
      expect(res.body.matchId).toBe(match.id);

      const auction = await prisma.dateAuction.findUniqueOrThrow({ where: { id } });
      expect(auction).toMatchObject({ status: 'RESOLVED', winningBidId: winner.id });
      expect(auction.endedAt).not.toBeNull();
      expect(await prisma.auctionBid.count({ where: { auctionId: id, status: 'ACTIVE' } })).toBe(0);
      expect((await prisma.auctionQueueEntry.findFirstOrThrow({ where: { auctionId: id } })).status).toBe('EXPIRED');

      const won = await prisma.notification.findMany({ where: { type: 'AUCTION_WON' } });
      expect(won.filter((n) => n.userId === ids.pool2)).toHaveLength(1);
      expect(won.find((n) => n.userId === ids.pool2)?.matchId).toBe(match.id);
      const notSelected = await prisma.notification.findMany({ where: { type: 'AUCTION_BID_NOT_SELECTED', actorId: ids.host } });
      expect(notSelected.map((n) => n.userId).sort()).toEqual(
        POOL.slice(0, POOL_BID_CAP).filter((p) => p !== 'pool2').map((p) => ids[p]).sort());

      const loser = await request(app).get(`/api/auctions/${id}`).set(auth('pool1'));
      expect(loser.status).toBe(200);
      const json = JSON.stringify(loser.body);
      expect(json).not.toContain(winner.id);
      expect(json).not.toContain(ids.pool2);
      expect(loser.body.viewer.bid.status).toBe('REJECTED');

      // A spectator can no longer see the ended auction at all.
      expect((await request(app).get(`/api/auctions/${id}`).set(auth('spectator'))).status).toBe(404);
      expect((await request(app).post(`/api/auctions/${id}/select/${winner.id}`).set(auth('host'))).status).toBe(409);
    });
  });

  describe('expiry (expire-on-read)', () => {
    it('expires overdue auctions on the next request and notifies active bidders', async () => {
      const id = await openAuction();
      await fillPool(id, 3);
      await prisma.dateAuction.update({ where: { id }, data: { closesAt: new Date(Date.now() - 1000) } });

      const list = await request(app).get('/api/auctions/active').set(auth('spectator'));
      expect(list.body.auctions.find((a: { id: string }) => a.id === id)).toBeUndefined();
      const auction = await prisma.dateAuction.findUniqueOrThrow({ where: { id } });
      expect(auction.status).toBe('EXPIRED');
      expect(auction.endedAt).not.toBeNull();
      expect(await prisma.notification.count({ where: { type: 'AUCTION_BID_NOT_SELECTED', actorId: ids.host } })).toBe(3);
      expect(await prisma.notification.count({ where: { type: 'AUCTION_WON', actorId: ids.host } })).toBe(0);
      expect((await bid(id, 'pool5')).status).toBe(409);
    });

    it('expires exactly once when several requests sweep at the same time', async () => {
      const id = await openAuction();
      await fillPool(id, 2);
      await prisma.dateAuction.update({ where: { id }, data: { closesAt: new Date(Date.now() - 1000) } });
      await Promise.all(['spectator', 'pool3', 'pool4', 'pool5'].map((w) => request(app).get('/api/auctions/active').set(auth(w))));
      expect(await prisma.notification.count({ where: { type: 'AUCTION_BID_NOT_SELECTED', actorId: ids.host } })).toBe(2);
    });
  });
});
