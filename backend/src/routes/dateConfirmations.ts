/**
 * DATE CONFIRMATION & NO-SHOW ACCOUNTABILITY
 * Mounted at /api. Every route authenticates individually (a router-level
 * middleware here would run for every /api request that reaches this router).
 *
 * Privacy: the accountability endpoint is self-service only. No endpoint
 * exposes another user's tier or records.
 */
import express from 'express';
import type { DateConfirmation } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { currentUser, HttpError, sendError, serializable } from '../lib/http';
import { canReviewDisputes, getAccountabilityStatus, NO_SHOW_DECAY_DAYS } from '../lib/accountability';
import { loadConfirmation, loadLatestConfirmationForMatch, partyOf, settleConfirmation, sweepDateConfirmations, type Party } from '../lib/dateConfirmations';

const router = express.Router();
const AREA = 'DateConfirmations';

async function sweep() {
  try { await sweepDateConfirmations(); } catch (err) { console.error('Date confirmation sweep failed:', err); }
}

function serialize(c: DateConfirmation, party: Party) {
  const mine = party === 'host' ? c.hostConfirmed : c.bidderConfirmed;
  return {
    id: c.id,
    matchId: c.matchId,
    status: c.status,
    promptAt: c.promptAt.toISOString(),
    windowClosesAt: c.windowClosesAt.toISOString(),
    respondedByMe: mine !== null,
    // Only ever your own answer. The other person's answer is never revealed.
    myAnswer: mine,
  };
}

// ── GET /users/me/accountability — your own tier, and the records behind it ──
router.get('/users/me/accountability', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    await sweep();
    const me = await currentUser(req);
    const now = new Date();
    const [status, records] = await Promise.all([
      getAccountabilityStatus(me.id, prisma, now),
      // Unexpired records, including disputed ones (shown as disputed, not counted).
      prisma.noShowRecord.findMany({
        where: { reportedUserId: me.id, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true, expiresAt: true, disputed: true, disputeStatus: true, reporterUser: { select: { id: true, firstName: true } } },
      }),
    ]);
    res.json({
      ...status,
      decayDays: NO_SHOW_DECAY_DAYS,
      records: records.map((r) => ({
        id: r.id, createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(), disputed: r.disputed,
        disputeStatus: r.disputeStatus,
        dateWith: r.reporterUser, // the person you were matched with; you already know who they are
      })),
    });
  } catch (err) {
    sendError(res, err, 'Failed to load accountability status', AREA);
  }
});

// ── GET /date-confirmations/by-match/:matchId — the prompt for one of your matches ─
router.get('/date-confirmations/by-match/:matchId', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    await sweep();
    const me = await currentUser(req);
    const c = await loadLatestConfirmationForMatch(prisma, req.params.matchId);
    const party = c && partyOf(c, me.id);
    if (!c || !party) throw new HttpError(404, { error: 'No date confirmation for this match' });
    res.json({ dateConfirmation: serialize(c, party) });
  } catch (err) {
    sendError(res, err, 'Failed to load date confirmation', AREA);
  }
});

// ── POST /date-confirmations/:id/respond { didItHappen } ─────────────────────
router.post('/date-confirmations/:id/respond', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ didItHappen: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'didItHappen must be true or false' });
  try {
    const me = await currentUser(req);
    const now = new Date();
    const result = await serializable(async (tx) => {
      const c = await loadConfirmation(tx, { id: req.params.id });
      if (!c) throw new HttpError(404, { error: 'Date confirmation not found' });
      const party = partyOf(c, me.id);
      if (!party) throw new HttpError(403, { error: 'Only the two people on this date can answer' });
      if (c.status !== 'PENDING') throw new HttpError(409, { error: 'This has already been settled', code: 'ALREADY_RESOLVED' });
      if (now >= c.windowClosesAt) {
        // Too late to answer; settle it on the way out (committed, unlike a throw).
        await settleConfirmation(tx, c.id, now);
        return { closed: true as const };
      }
      const field = party === 'host' ? 'hostConfirmed' : 'bidderConfirmed';
      const answered = await tx.dateConfirmation.updateMany({
        where: { id: c.id, status: 'PENDING', [field]: null },
        data: { [field]: parsed.data.didItHappen },
      });
      if (!answered.count) throw new HttpError(409, { error: "You've already answered", code: 'ALREADY_RESPONDED' });
      const settled = await settleConfirmation(tx, c.id, now);
      return { closed: false as const, confirmation: serialize(settled!, party) };
    });
    if (result.closed) return res.status(409).json({ error: 'The window to answer has closed', code: 'WINDOW_CLOSED' });
    res.json({ dateConfirmation: result.confirmation });
  } catch (err) {
    sendError(res, err, 'Failed to record your answer', AREA);
  }
});

// ── POST /no-show-records/:id/dispute — only the person the record is against ─
router.post('/no-show-records/:id/dispute', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const me = await currentUser(req);
    const now = new Date();
    const status = await serializable(async (tx) => {
      const record = await tx.noShowRecord.findUnique({ where: { id: req.params.id } });
      // 404 (not 403) for other people's records: don't confirm they exist.
      if (!record || record.reportedUserId !== me.id) throw new HttpError(404, { error: 'Record not found' });
      const report = await tx.report.create({
        data: {
          reporterId: me.id, reportedId: record.reporterUserId, reason: 'NO_SHOW',
          description: `Disputed no-show record ${record.id} (date confirmation ${record.dateConfirmationId}). ` +
            'The person it was filed against says it is wrong; review is required before its accountability effect changes.',
        },
      });
      const flipped = await tx.noShowRecord.updateMany({
        where: { id: record.id, disputeStatus: 'NONE' },
        data: { disputeStatus: 'PENDING', disputedAt: now, disputeReportId: report.id },
      });
      if (!flipped.count) throw new HttpError(409, { error: 'Already disputed', code: 'ALREADY_DISPUTED' });
      return getAccountabilityStatus(me.id, tx, now);
    });
    res.json({ disputeStatus: 'PENDING', accountability: status });
  } catch (err) {
    sendError(res, err, 'Failed to dispute record', AREA);
  }
});

// Review access is fail-closed and granted only to Firebase UIDs configured by operations.
router.patch('/no-show-records/:id/dispute', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ decision: z.enum(['approve', 'reject']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Decision must be approve or reject' });
  try {
    if (!canReviewDisputes(req.user!.uid)) throw new HttpError(403, { error: 'Dispute reviewer access required' });
    const now = new Date();
    const result = await serializable(async (tx) => {
      const record = await tx.noShowRecord.findUnique({ where: { id: req.params.id } });
      if (!record) throw new HttpError(404, { error: 'Record not found' });
      if (record.disputeStatus !== 'PENDING') throw new HttpError(409, { error: 'Dispute is not pending' });
      const approved = parsed.data.decision === 'approve';
      await tx.noShowRecord.update({
        where: { id: record.id },
        data: {
          disputeStatus: approved ? 'APPROVED' : 'REJECTED',
          disputed: approved,
          disputeResolvedAt: now,
        },
      });
      if (record.disputeReportId) {
        await tx.report.update({
          where: { id: record.disputeReportId },
          data: { status: approved ? 'RESOLVED' : 'DISMISSED' },
        });
      }
      return {
        disputeStatus: approved ? 'APPROVED' as const : 'REJECTED' as const,
        accountability: await getAccountabilityStatus(record.reportedUserId, tx, now),
      };
    });
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Failed to resolve dispute', AREA);
  }
});

export default router;
