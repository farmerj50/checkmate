import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/server';
import { prisma } from '../src/lib/prisma';
import { NO_SHOW_DECAY_DAYS } from '../src/lib/accountability';
import { CONFIRM_WINDOW_HOURS, createDateConfirmation, DATE_WINDOW_HOURS, sweepDateConfirmations } from '../src/lib/dateConfirmations';

/** DB-backed: date confirmations, no-show records and the tier limits they impose on auctions. */
const PREFIX = 'demo_acct_';
const token = (name: string) => `${PREFIX}${name}`;
const auth = (name: string) => ({ Authorization: `Bearer ${token(name)}` });
const ids: Record<string, string> = {};
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const PLAN = 'Picnic at the botanical garden, then tacos at the night market';

const NAMES = ['host', 'host2', 'bidder', 'rival', 'reviewer', 'outsider', 'r1', 'r2', 'r3', 'r4', 'r5'];

async function cleanup() {
  await prisma.user.deleteMany({ where: { firebaseUid: { startsWith: PREFIX } } });
}

async function makeUsers() {
  await prisma.user.createMany({
    data: NAMES.map((n) => ({
      firebaseUid: token(n), email: `${n}@acct.test`, firstName: n, lastName: 'Test',
      dateOfBirth: new Date(Date.UTC(1992, 0, 1)), gender: 'OTHER' as const, location: 'Testville',
      profilePictures: [], profileVideos: [], lookingFor: 'FRIENDSHIP' as const,
    })),
  });
  for (const r of await prisma.user.findMany({ where: { firebaseUid: { startsWith: PREFIX } }, select: { id: true, firebaseUid: true } })) {
    ids[r.firebaseUid.slice(PREFIX.length)] = r.id;
  }
}

async function openAuction(host = 'host') {
  const res = await request(app).post('/api/auctions').set(auth(host));
  expect(res.status).toBe(201);
  return res.body.auction.id as string;
}
const bid = (auctionId: string, who: string) =>
  request(app).post(`/api/auctions/${auctionId}/bids`).set(auth(who)).send({ text: PLAN });

/** host opens, bidder bids, host picks → returns the DateConfirmation. */
async function wonAuction() {
  const auctionId = await openAuction();
  const placed = await bid(auctionId, 'bidder');
  const sel = await request(app).post(`/api/auctions/${auctionId}/select/${placed.body.bid.id}`).set(auth('host'));
  expect(sel.status).toBe(200);
  return prisma.dateConfirmation.findUniqueOrThrow({ where: { auctionId } });
}
const respond = (id: string, who: string, didItHappen: boolean) =>
  request(app).post(`/api/date-confirmations/${id}/respond`).set(auth(who)).send({ didItHappen });
const accountability = (who: string) => request(app).get('/api/users/me/accountability').set(auth(who));

/**
 * A real record needs a real (resolved) confirmation behind it: one ended
 * auction + match per reporter, since a pair can only share one match.
 */
async function seedRecord(reported: string, reporter: string, opts: { expiresAt?: Date; disputed?: boolean } = {}) {
  const auction = await prisma.dateAuction.create({
    data: { hostId: ids[reporter], status: 'RESOLVED', closesAt: new Date(), endedAt: new Date(Date.now() - 30 * DAY) },
  });
  const [u1, u2] = [ids[reported], ids[reporter]].sort();
  const match = await prisma.match.create({ data: { user1Id: u1, user2Id: u2 } });
  const conf = await prisma.dateConfirmation.create({
    data: { matchId: match.id, auctionId: auction.id, windowClosesAt: new Date(), status: 'NO_SHOW_REPORTED', resolvedAt: new Date() },
  });
  return prisma.noShowRecord.create({
    data: {
      dateConfirmationId: conf.id, reportedUserId: ids[reported], reporterUserId: ids[reporter],
      expiresAt: opts.expiresAt ?? new Date(Date.now() + NO_SHOW_DECAY_DAYS * DAY), disputed: opts.disputed ?? false,
    },
  });
}

describe('Date confirmation & no-show accountability (e2e)', () => {
  beforeEach(async () => {
    process.env.ACCOUNTABILITY_REVIEWER_UIDS = token('reviewer');
    await cleanup();
    await makeUsers();
  });
  afterAll(async () => { delete process.env.ACCOUNTABILITY_REVIEWER_UIDS; await cleanup(); await prisma.$disconnect(); });

  describe('winner selection', () => {
    it('opens a confirmation in the same step as the match, with 72h to meet + 48h to answer', async () => {
      const before = Date.now();
      const c = await wonAuction();
      const match = await prisma.match.findUniqueOrThrow({ where: { id: c.matchId } });
      expect([match.user1Id, match.user2Id].sort()).toEqual([ids.host, ids.bidder].sort());
      expect(c.status).toBe('PENDING');
      expect(c.promptAt.getTime() - before).toBeGreaterThanOrEqual(DATE_WINDOW_HOURS * HOUR - 5000);
      expect(c.promptAt.getTime() - before).toBeLessThan(DATE_WINDOW_HOURS * HOUR + 60_000);
      expect(c.windowClosesAt.getTime() - c.promptAt.getTime()).toBe(CONFIRM_WINDOW_HOURS * HOUR);
      // Not prompted right away.
      await accountability('host');
      expect(await prisma.notification.count({ where: { type: 'DATE_CONFIRMATION_PROMPT', matchId: c.matchId } })).toBe(0);
    });

    it('creates a new confirmation for a repeat win by the same pair and reuses it for the same auction', async () => {
      const first = await wonAuction();
      const secondAuction = await prisma.dateAuction.create({
        data: { hostId: ids.host, status: 'RESOLVED', closesAt: new Date(), endedAt: new Date() },
      });
      const now = new Date();
      const second = await prisma.$transaction((tx) => createDateConfirmation(tx, first.matchId, secondAuction.id, now));
      const retried = await prisma.$transaction((tx) => createDateConfirmation(tx, first.matchId, secondAuction.id, now));
      expect(second.id).not.toBe(first.id);
      expect(retried.id).toBe(second.id);
      expect(await prisma.dateConfirmation.count({ where: { matchId: first.matchId } })).toBe(2);
      const latest = await request(app).get(`/api/date-confirmations/by-match/${first.matchId}`).set(auth('host'));
      expect(latest.body.dateConfirmation.id).toBe(second.id);
    });

    it('sends the prompt once, when it comes due, only to people who have not answered', async () => {
      const c = await wonAuction();
      expect((await respond(c.id, 'host', true)).status).toBe(200); // answering early is allowed
      await prisma.dateConfirmation.update({ where: { id: c.id }, data: { promptAt: new Date(Date.now() - 1000) } });
      await Promise.all([accountability('host'), accountability('bidder'), request(app).get('/api/auctions/active').set(auth('rival'))]);
      await accountability('host');
      const prompts = await prisma.notification.findMany({ where: { type: 'DATE_CONFIRMATION_PROMPT', matchId: c.matchId } });
      expect(prompts.map((p) => [p.userId, p.actorId])).toEqual([[ids.bidder, ids.host]]);
    });

    it('rolls prompt state back on notification failure, then retries without duplicates', async () => {
      const c = await wonAuction();
      await prisma.dateConfirmation.update({ where: { id: c.id }, data: { promptAt: new Date(Date.now() - 1000) } });
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION fail_date_prompt_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW."type"::text = 'DATE_CONFIRMATION_PROMPT' THEN RAISE EXCEPTION 'fixture prompt failure'; END IF;
          RETURN NEW;
        END $$
      `);
      await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_date_prompt_fixture BEFORE INSERT ON "notifications"
        FOR EACH ROW EXECUTE FUNCTION fail_date_prompt_fixture()`);
      try {
        await expect(sweepDateConfirmations()).rejects.toThrow();
        expect((await prisma.dateConfirmation.findUniqueOrThrow({ where: { id: c.id } })).promptSentAt).toBeNull();
        expect(await prisma.notification.count({ where: { type: 'DATE_CONFIRMATION_PROMPT', matchId: c.matchId } })).toBe(0);
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_date_prompt_fixture ON "notifications"');
        await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS fail_date_prompt_fixture()');
      }
      await sweepDateConfirmations();
      await sweepDateConfirmations();
      expect((await prisma.dateConfirmation.findUniqueOrThrow({ where: { id: c.id } })).promptSentAt).not.toBeNull();
      expect(await prisma.notification.count({ where: { type: 'DATE_CONFIRMATION_PROMPT', matchId: c.matchId } })).toBe(2);
    });
  });

  describe('answering', () => {
    it('both yes → CONFIRMED_BOTH, no record', async () => {
      const c = await wonAuction();
      const first = await respond(c.id, 'host', true);
      expect(first.body.dateConfirmation).toMatchObject({ status: 'PENDING', respondedByMe: true, myAnswer: true });
      const second = await respond(c.id, 'bidder', true);
      expect(second.body.dateConfirmation.status).toBe('CONFIRMED_BOTH');
      expect(await prisma.noShowRecord.count({ where: { dateConfirmationId: c.id } })).toBe(0);
    });

    it('host says no, bidder says yes → the record lands on the BIDDER, filed by the host', async () => {
      const c = await wonAuction();
      await respond(c.id, 'host', false);
      const res = await respond(c.id, 'bidder', true);
      expect(res.body.dateConfirmation.status).toBe('NO_SHOW_REPORTED');
      const rec = await prisma.noShowRecord.findUniqueOrThrow({ where: { dateConfirmationId: c.id } });
      expect(rec.reportedUserId).toBe(ids.bidder);
      expect(rec.reporterUserId).toBe(ids.host);
      expect(Math.round((rec.expiresAt.getTime() - rec.createdAt.getTime()) / DAY)).toBe(NO_SHOW_DECAY_DAYS);
      expect((await accountability('bidder')).body).toMatchObject({ tier: 'REDUCED_CAPACITY', activeRecordCount: 1 });
      expect((await accountability('host')).body).toMatchObject({ tier: 'NONE', activeRecordCount: 0 });
      expect(await prisma.notification.count({ where: { userId: ids.bidder, type: 'ACCOUNTABILITY_RESTRICTED' } })).toBe(1);
    });

    it('bidder says no, host says yes → the record lands on the HOST', async () => {
      const c = await wonAuction();
      await respond(c.id, 'bidder', false);
      await respond(c.id, 'host', true);
      const rec = await prisma.noShowRecord.findUniqueOrThrow({ where: { dateConfirmationId: c.id } });
      expect([rec.reportedUserId, rec.reporterUserId]).toEqual([ids.host, ids.bidder]);
    });

    it('both no → SILENT, no record', async () => {
      const c = await wonAuction();
      await respond(c.id, 'host', false);
      expect((await respond(c.id, 'bidder', false)).body.dateConfirmation.status).toBe('SILENT');
      expect(await prisma.noShowRecord.count()).toBe(0);
    });

    it('one answer each; outsiders can\'t answer; never shows the other person\'s answer', async () => {
      const c = await wonAuction();
      expect((await respond(c.id, 'rival', true)).status).toBe(403);
      await respond(c.id, 'host', false);
      const again = await respond(c.id, 'host', true);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_RESPONDED');
      const view = await request(app).get(`/api/date-confirmations/by-match/${c.matchId}`).set(auth('bidder'));
      expect(view.body.dateConfirmation).toMatchObject({ status: 'PENDING', respondedByMe: false, myAnswer: null });
      expect(JSON.stringify(view.body)).not.toMatch(/hostConfirmed|bidderConfirmed/);
      expect((await request(app).get(`/api/date-confirmations/by-match/${c.matchId}`).set(auth('rival'))).status).toBe(404);
    });

    it('simultaneous answers settle exactly once', async () => {
      const c = await wonAuction();
      await Promise.all([respond(c.id, 'host', false), respond(c.id, 'bidder', true)]);
      expect(await prisma.noShowRecord.count({ where: { dateConfirmationId: c.id } })).toBe(1);
      expect((await prisma.dateConfirmation.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('NO_SHOW_REPORTED');
    });
  });

  describe('deadline (expire-on-read)', () => {
    const closeWindow = (id: string) => prisma.dateConfirmation.update({
      where: { id }, data: { promptAt: new Date(Date.now() - 49 * HOUR), windowClosesAt: new Date(Date.now() - 1000) },
    });

    it('"no" + silence → record against the silent party', async () => {
      const c = await wonAuction();
      await respond(c.id, 'host', false);
      await closeWindow(c.id);
      await accountability('rival'); // anyone's request sweeps
      const rec = await prisma.noShowRecord.findUniqueOrThrow({ where: { dateConfirmationId: c.id } });
      expect([rec.reportedUserId, rec.reporterUserId]).toEqual([ids.bidder, ids.host]);
    });

    it('"yes" + silence → SILENT, no record', async () => {
      const c = await wonAuction();
      await respond(c.id, 'bidder', true);
      await closeWindow(c.id);
      await accountability('rival');
      expect((await prisma.dateConfirmation.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('SILENT');
      expect(await prisma.noShowRecord.count()).toBe(0);
    });

    it('nobody answers → SILENT; late answers are refused', async () => {
      const c = await wonAuction();
      await closeWindow(c.id);
      const late = await respond(c.id, 'host', false);
      expect(late.status).toBe(409);
      expect((await prisma.dateConfirmation.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('SILENT');
      expect(await prisma.noShowRecord.count()).toBe(0);
    });
  });

  describe('tiers', () => {
    it('expired records do not count', async () => {
      await seedRecord('bidder', 'r1', { expiresAt: new Date(Date.now() - 1000) });
      await seedRecord('bidder', 'r2');
      expect((await accountability('bidder')).body).toMatchObject({ tier: 'REDUCED_CAPACITY', activeRecordCount: 1 });
    });

    it('keeps a pending dispute enforced until an authorized reviewer approves it', async () => {
      const recs = await Promise.all(['r1', 'r2', 'r3'].map((r) => seedRecord('bidder', r)));
      expect((await accountability('bidder')).body.tier).toBe('HOSTING_BLOCKED');
      expect((await request(app).post(`/api/no-show-records/${recs[0].id}/dispute`).set(auth('rival'))).status).toBe(404);
      const res = await request(app).post(`/api/no-show-records/${recs[0].id}/dispute`).set(auth('bidder'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ disputeStatus: 'PENDING', accountability: { tier: 'HOSTING_BLOCKED', activeRecordCount: 3 } });
      expect((await request(app).post('/api/auctions').set(auth('bidder'))).status).toBe(403);
      expect((await request(app).post(`/api/no-show-records/${recs[0].id}/dispute`).set(auth('bidder'))).status).toBe(409);
      expect((await request(app).patch(`/api/no-show-records/${recs[0].id}/dispute`).set(auth('rival')).send({ decision: 'approve' })).status).toBe(403);
      const resolved = await request(app).patch(`/api/no-show-records/${recs[0].id}/dispute`).set(auth('reviewer')).send({ decision: 'approve' });
      expect(resolved.body).toMatchObject({ disputeStatus: 'APPROVED', accountability: { tier: 'REDUCED_CAPACITY', activeRecordCount: 2 } });
      const report = await prisma.report.findFirstOrThrow({ where: { reporterId: ids.bidder, reason: 'NO_SHOW' } });
      expect(report.reportedId).toBe(ids.r1);
      expect(report.status).toBe('RESOLVED');
      const status = (await accountability('bidder')).body;
      expect(status.records.find((r: { id: string }) => r.id === recs[0].id).disputed).toBe(true);
    });

    it('keeps the penalty when an authorized reviewer rejects the dispute', async () => {
      const record = await seedRecord('bidder', 'r1');
      await request(app).post(`/api/no-show-records/${record.id}/dispute`).set(auth('bidder'));
      const resolved = await request(app).patch(`/api/no-show-records/${record.id}/dispute`).set(auth('reviewer')).send({ decision: 'reject' });
      expect(resolved.body).toMatchObject({ disputeStatus: 'REJECTED', accountability: { tier: 'REDUCED_CAPACITY', activeRecordCount: 1 } });
      const stored = await prisma.noShowRecord.findUniqueOrThrow({ where: { id: record.id } });
      expect(stored).toMatchObject({ disputed: false, disputeStatus: 'REJECTED' });
      expect((await prisma.report.findUniqueOrThrow({ where: { id: stored.disputeReportId! } })).status).toBe('DISMISSED');
    });

    it('REDUCED_CAPACITY: one bid at a time, enforced server-side (also against races)', async () => {
      await seedRecord('bidder', 'r1');
      const a = await openAuction('host');
      const b = await openAuction('host2');
      expect((await bid(a, 'bidder')).status).toBe(201);
      const second = await bid(b, 'bidder');
      expect(second.status).toBe(403);
      expect(second.body).toMatchObject({ code: 'ACCOUNTABILITY_RESTRICTED', tier: 'REDUCED_CAPACITY', accountability: '/api/users/me/accountability' });
      const view = (await request(app).get(`/api/auctions/${b}`).set(auth('bidder'))).body.viewer;
      expect(view).toMatchObject({ canBid: false, bidRestricted: true });

      await prisma.auctionBid.deleteMany({ where: { bidderId: ids.bidder } });
      const race = await Promise.all([bid(a, 'bidder'), bid(b, 'bidder')]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 403]);
      expect(await prisma.auctionBid.count({ where: { bidderId: ids.bidder, status: 'ACTIVE' } })).toBe(1);
    });

    it('REDUCED_CAPACITY: 14-day hosting cooldown instead of 7', async () => {
      await prisma.dateAuction.create({
        data: { hostId: ids.bidder, status: 'EXPIRED', closesAt: new Date(), endedAt: new Date(Date.now() - 10 * DAY) },
      });
      expect((await request(app).post('/api/auctions').set(auth('bidder'))).status).toBe(201);
      await prisma.dateAuction.deleteMany({ where: { hostId: ids.bidder, status: 'OPEN' } });
      await seedRecord('bidder', 'r1');
      const res = await request(app).post('/api/auctions').set(auth('bidder'));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('COOLDOWN');
    });

    it('HOSTING_BLOCKED: opt-in refused with a 403 that says why; one bid still allowed', async () => {
      for (const r of ['r1', 'r2', 'r3']) await seedRecord('bidder', r);
      const res = await request(app).post('/api/auctions').set(auth('bidder'));
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'ACCOUNTABILITY_RESTRICTED', tier: 'HOSTING_BLOCKED' });
      expect(res.body.error).toMatch(/expire after 60 days/);
      const me = (await request(app).get('/api/auctions/me').set(auth('bidder'))).body;
      expect(me).toMatchObject({ canOpen: false, blockedReason: 'ACCOUNTABILITY', accountabilityTier: 'HOSTING_BLOCKED' });
      const a = await openAuction();
      expect((await bid(a, 'bidder')).status).toBe(201);
    });

    it('ESCALATED: no bids, no entrance requests', async () => {
      for (const r of ['r1', 'r2', 'r3', 'r4', 'r5']) await seedRecord('bidder', r);
      const a = await openAuction();
      const res = await bid(a, 'bidder');
      expect(res.status).toBe(403);
      expect(res.body.tier).toBe('ESCALATED');
      await prisma.user.update({ where: { id: ids.host }, data: { ageRangeMax: 25 } }); // bidder now outside filters
      expect((await request(app).post(`/api/auctions/${a}/entrance-requests`).set(auth('bidder'))).status).toBe(403);
    });

    it('crossing into ESCALATED hands off to the Report queue', async () => {
      for (const r of ['r1', 'r2', 'r3', 'r4']) await seedRecord('bidder', r);
      const c = await wonAuction(); // bidder still has one bid allowed at HOSTING_BLOCKED
      await respond(c.id, 'host', false);
      await respond(c.id, 'bidder', true);
      expect((await accountability('bidder')).body.tier).toBe('ESCALATED');
      const report = await prisma.report.findFirstOrThrow({ where: { reportedId: ids.bidder, reason: 'NO_SHOW' } });
      expect(report.reporterId).toBe(ids.host);
      expect(report.description).toMatch(/ESCALATED/);
    });

    it('only ever shows you your own status', async () => {
      await seedRecord('bidder', 'r1');
      const host = (await accountability('host')).body;
      expect(host).toMatchObject({ tier: 'NONE', activeRecordCount: 0, records: [] });
      expect(JSON.stringify(host)).not.toContain(ids.bidder);
    });
  });
});
