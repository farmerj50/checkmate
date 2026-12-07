import type { DateConfirmationStatus, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { serializable } from './http';
import { getAccountabilityTier, noShowExpiry, TIER_RANK } from './accountability';

/**
 * After a won auction, both people are asked "did your date happen?".
 *   match ── 72h to meet ──▶ promptAt ── 48h to answer ──▶ windowClosesAt
 * The prompt goes out at promptAt; answers are accepted any time until
 * windowClosesAt. There's no job scheduler in this repo, so both the prompt and
 * the deadline are applied on read (sweepDateConfirmations), like auction expiry.
 */
export const DATE_WINDOW_HOURS = 72;
export const CONFIRM_WINDOW_HOURS = 48;
const HOUR_MS = 60 * 60 * 1000;

export type Party = 'host' | 'bidder';

export interface Outcome {
  status: DateConfirmationStatus;
  /** Who gets the NoShowRecord (only for NO_SHOW_REPORTED). The reporter is always the other party. */
  reported: Party | null;
}

const other = (p: Party): Party => (p === 'host' ? 'bidder' : 'host');

/**
 * The resolution rule, kept pure so it can be tested exhaustively.
 * The person who answers "no" is the REPORTER; the record goes against the OTHER party.
 *   yes + yes                → CONFIRMED_BOTH
 *   no  + no                 → SILENT (neutral, not mutual guilt)
 *   no  + yes                → NO_SHOW_REPORTED against the one who said yes
 *   window closed, no + –    → NO_SHOW_REPORTED against the silent one
 *   window closed, yes + –   → SILENT (don't punish a missed notification)
 *   window closed, – + –     → SILENT
 *   window open, any blank   → still PENDING
 */
export function resolveOutcome(hostSaid: boolean | null, bidderSaid: boolean | null, windowClosed: boolean): Outcome {
  if (hostSaid !== null && bidderSaid !== null) {
    if (hostSaid && bidderSaid) return { status: 'CONFIRMED_BOTH', reported: null };
    if (!hostSaid && !bidderSaid) return { status: 'SILENT', reported: null };
    const reporter: Party = hostSaid ? 'bidder' : 'host';
    return { status: 'NO_SHOW_REPORTED', reported: other(reporter) };
  }
  if (!windowClosed) return { status: 'PENDING', reported: null };
  if (hostSaid === false) return { status: 'NO_SHOW_REPORTED', reported: 'bidder' };
  if (bidderSaid === false) return { status: 'NO_SHOW_REPORTED', reported: 'host' };
  return { status: 'SILENT', reported: null };
}

/** Called inside winner selection. One confirmation per auction; retries return the existing occurrence. */
export async function createDateConfirmation(tx: Prisma.TransactionClient, matchId: string, auctionId: string, now: Date) {
  const existing = await tx.dateConfirmation.findUnique({ where: { auctionId } });
  if (existing) return existing;
  const promptAt = new Date(now.getTime() + DATE_WINDOW_HOURS * HOUR_MS);
  return tx.dateConfirmation.create({
    data: { matchId, auctionId, promptAt, windowClosesAt: new Date(promptAt.getTime() + CONFIRM_WINDOW_HOURS * HOUR_MS) },
  });
}

const CONFIRMATION_PARTIES = {
  auction: { select: { hostId: true } },
  match: { select: { user1Id: true, user2Id: true } },
} as const;

type ConfirmationWithParties = Prisma.DateConfirmationGetPayload<{ include: typeof CONFIRMATION_PARTIES }>;

export function partyIds(c: ConfirmationWithParties) {
  const hostId = c.auction.hostId;
  const bidderId = c.match.user1Id === hostId ? c.match.user2Id : c.match.user1Id;
  return { hostId, bidderId };
}

export function partyOf(c: ConfirmationWithParties, userId: string): Party | null {
  const { hostId, bidderId } = partyIds(c);
  return userId === hostId ? 'host' : userId === bidderId ? 'bidder' : null;
}

export function loadConfirmation(db: Prisma.TransactionClient, where: Prisma.DateConfirmationWhereUniqueInput) {
  return db.dateConfirmation.findUnique({ where, include: CONFIRMATION_PARTIES });
}

export function loadLatestConfirmationForMatch(db: Prisma.TransactionClient, matchId: string) {
  return db.dateConfirmation.findFirst({
    where: { matchId }, include: CONFIRMATION_PARTIES, orderBy: [{ promptAt: 'desc' }, { id: 'desc' }],
  });
}

/**
 * Resolve a PENDING confirmation if its answers (or the deadline) allow it.
 * Idempotent: the status flip is conditional, so racing callers can't double-file.
 */
export async function settleConfirmation(tx: Prisma.TransactionClient, id: string, now: Date) {
  const c = await loadConfirmation(tx, { id });
  if (!c || c.status !== 'PENDING') return c;
  const outcome = resolveOutcome(c.hostConfirmed, c.bidderConfirmed, now >= c.windowClosesAt);
  if (outcome.status === 'PENDING') return c;

  const flipped = await tx.dateConfirmation.updateMany({
    where: { id, status: 'PENDING' }, data: { status: outcome.status, resolvedAt: now },
  });
  if (!flipped.count) return loadConfirmation(tx, { id });

  if (outcome.reported) {
    const { hostId, bidderId } = partyIds(c);
    const reportedUserId = outcome.reported === 'host' ? hostId : bidderId;
    const reporterUserId = outcome.reported === 'host' ? bidderId : hostId;
    await fileNoShowRecord(tx, { dateConfirmationId: id, reportedUserId, reporterUserId, now });
  }
  return loadConfirmation(tx, { id });
}

/**
 * Create the record, tell the person if it moved them into a stricter tier, and
 * when it reaches ESCALATED, hand off to the existing Report queue (no parallel
 * punishment system).
 */
async function fileNoShowRecord(
  tx: Prisma.TransactionClient,
  r: { dateConfirmationId: string; reportedUserId: string; reporterUserId: string; now: Date },
) {
  const before = await getAccountabilityTier(r.reportedUserId, tx, r.now);
  const record = await tx.noShowRecord.create({
    data: {
      dateConfirmationId: r.dateConfirmationId, reportedUserId: r.reportedUserId, reporterUserId: r.reporterUserId,
      createdAt: r.now, expiresAt: noShowExpiry(r.now),
    },
  });
  const after = await getAccountabilityTier(r.reportedUserId, tx, r.now);
  if (TIER_RANK[after] > TIER_RANK[before]) {
    await tx.notification.create({ data: { userId: r.reportedUserId, type: 'ACCOUNTABILITY_RESTRICTED' } });
    if (after === 'ESCALATED') {
      await tx.report.create({
        data: {
          reporterId: r.reporterUserId, reportedId: r.reportedUserId, reason: 'NO_SHOW',
          description: `Auto-filed: reached the ESCALATED no-show tier (5+ active records). Latest record ${record.id}.`,
        },
      });
    }
  }
  return record;
}

/**
 * Expire-on-read for confirmations: send due prompts (once), then resolve
 * confirmations whose answer window has closed.
 */
export async function sweepDateConfirmations(now = new Date()) {
  const due = await prisma.dateConfirmation.findMany({
    where: { status: 'PENDING', promptAt: { lte: now }, promptSentAt: null },
    include: CONFIRMATION_PARTIES, take: 50,
  });
  let prompted = 0;
  for (const c of due) {
    const sent = await serializable(async (tx) => {
      const current = await loadConfirmation(tx, { id: c.id });
      if (!current || current.status !== 'PENDING' || current.promptSentAt || current.promptAt > now) return false;
      const claimed = await tx.dateConfirmation.updateMany({
        where: { id: current.id, status: 'PENDING', promptSentAt: null }, data: { promptSentAt: now },
      });
      if (!claimed.count) return false;
      const { hostId, bidderId } = partyIds(current);
      // State and durable notification rows commit together. A failed insert
      // rolls promptSentAt back, allowing the next sweep to retry safely.
      const data = [
        current.hostConfirmed === null && { userId: hostId, actorId: bidderId },
        current.bidderConfirmed === null && { userId: bidderId, actorId: hostId },
      ].filter((x): x is { userId: string; actorId: string } => !!x)
        .map((x) => ({ ...x, type: 'DATE_CONFIRMATION_PROMPT' as const, matchId: current.matchId }));
      if (data.length) await tx.notification.createMany({ data });
      return true;
    });
    if (sent) prompted++;
  }

  const closing = await prisma.dateConfirmation.findMany({
    where: { status: 'PENDING', windowClosesAt: { lte: now } }, select: { id: true }, take: 50,
  });
  for (const { id } of closing) await serializable((tx) => settleConfirmation(tx, id, now));
  return { prompted, resolved: closing.length };
}
