/**
 * DARES
 * Anonymous dares scoped to the creator's followers. A follower claims a dare
 * (not anonymous) and completes it by attaching a normal video Post as proof.
 *
 * Anonymity rule: `creatorId` is never selected into any response body —
 * every read goes through DARE_PUBLIC_SELECT.
 */
import express from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { activeUserIdentityWhere, visibleUserWhere } from '../lib/access';
import { io } from '../lib/io';

const router = express.Router();

export const DARE_PUBLIC_SELECT = {
  id: true, text: true, status: true, createdAt: true, claimedById: true, proofPostId: true,
} as const;

const PageQuery = z.object({
  cursor: z.string().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
class InvalidCursor extends Error {}
function afterCursor(anchor: { id: string; createdAt: Date } | null) {
  return anchor ? { AND: [{ OR: [
    { createdAt: { lt: anchor.createdAt } },
    { createdAt: anchor.createdAt, id: { lt: anchor.id } },
  ] }] } : {};
}

/** Dares the viewer may see: open dares from people they follow, plus dares they've claimed. */
function visibleDareWhere(viewerId: string): Prisma.DareWhereInput {
  return {
    OR: [
      { status: 'OPEN', creatorId: { not: viewerId }, creator: { ...visibleUserWhere(viewerId), followers: { some: { followerId: viewerId } } } },
      { status: 'CLAIMED', claimedById: viewerId },
    ],
  };
}

function emitNotification(userId: string, payload: object) {
  try { io?.to(`user:${userId}`).emit('notification:new', payload); } catch { /* silent */ }
}

const AUTHOR_SELECT = {
  id: true, firstName: true, profilePictures: true, isVerified: true, profileVideo: true,
};

async function notify(userId: string, type: 'DARE_CLAIMED' | 'DARE_COMPLETED', actorId: string, postId?: string) {
  const notif = await prisma.notification.create({ data: { userId, type, actorId, postId: postId ?? null } });
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: AUTHOR_SELECT });
  emitNotification(userId, { ...notif, actor });
}

async function currentUserId(req: AuthenticatedRequest) {
  const me = await prisma.user.findUnique({ where: activeUserIdentityWhere(req.user!.uid), select: { id: true } });
  return me?.id ?? null;
}

// ── POST / ────────────────────────────────────────────────────────────────────
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ text: z.string().trim().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const meId = await currentUserId(req);
    if (!meId) return res.status(404).json({ error: 'User not found' });
    const dare = await prisma.dare.create({
      data: { creatorId: meId, text: parsed.data.text },
      select: DARE_PUBLIC_SELECT,
    });
    res.status(201).json({ dare });
  } catch {
    res.status(500).json({ error: 'Request could not be completed' });
  }
});

// ── GET /feed ─────────────────────────────────────────────────────────────────
router.get('/feed', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const query = PageQuery.safeParse(req.query);
  if (!query.success) return res.status(400).json({ error: 'Invalid pagination' });
  const { cursor, limit } = query.data;
  try {
    const meId = await currentUserId(req);
    if (!meId) return res.status(404).json({ error: 'User not found' });
    const where = visibleDareWhere(meId);
    const anchor = cursor ? await prisma.dare.findFirst({
      where: { AND: [where, { id: cursor }] }, select: { id: true, createdAt: true },
    }) : null;
    if (cursor && !anchor) throw new InvalidCursor();
    const rows = await prisma.dare.findMany({
      where: { AND: [where, afterCursor(anchor)] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      select: DARE_PUBLIC_SELECT,
    });
    const page = rows.slice(0, limit);
    res.json({ dares: page, nextCursor: rows.length > limit ? page[page.length - 1].id : null });
  } catch (error) {
    res.status(error instanceof InvalidCursor ? 400 : 500).json({ error: error instanceof InvalidCursor ? 'Invalid cursor' : 'Failed to load dares' });
  }
});

// ── POST /:dareId/claim ───────────────────────────────────────────────────────
router.post('/:dareId/claim', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const meId = await currentUserId(req);
    if (!meId) return res.status(404).json({ error: 'User not found' });

    // Must be a dare the viewer is allowed to see (follows the creator, not blocked, not their own).
    const dare = await prisma.dare.findFirst({
      where: {
        id: req.params.dareId, creatorId: { not: meId },
        creator: { ...visibleUserWhere(meId), followers: { some: { followerId: meId } } },
      },
      select: { id: true, status: true, creatorId: true },
    });
    if (!dare) return res.status(404).json({ error: 'Dare not found' });
    if (dare.status !== 'OPEN') return res.status(409).json({ error: 'Dare is no longer open' });

    // Conditional update so two simultaneous claims can't both win.
    const claimed = await prisma.dare.updateMany({
      where: { id: dare.id, status: 'OPEN' },
      data: { status: 'CLAIMED', claimedById: meId, claimedAt: new Date() },
    });
    if (!claimed.count) return res.status(409).json({ error: 'Dare is no longer open' });

    await notify(dare.creatorId, 'DARE_CLAIMED', meId).catch(() => null);
    const updated = await prisma.dare.findUnique({ where: { id: dare.id }, select: DARE_PUBLIC_SELECT });
    res.json({ dare: updated });
  } catch {
    res.status(500).json({ error: 'Request could not be completed' });
  }
});

// ── POST /:dareId/complete ────────────────────────────────────────────────────
router.post('/:dareId/complete', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ postId: z.string().min(1).max(128) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const meId = await currentUserId(req);
    if (!meId) return res.status(404).json({ error: 'User not found' });

    const dare = await prisma.dare.findUnique({
      where: { id: req.params.dareId },
      select: { id: true, status: true, creatorId: true, claimedById: true },
    });
    if (!dare) return res.status(404).json({ error: 'Dare not found' });
    if (dare.claimedById !== meId) return res.status(403).json({ error: 'Only the claimant can complete this dare' });
    if (dare.status !== 'CLAIMED') return res.status(409).json({ error: 'Dare is not awaiting proof' });

    const post = await prisma.post.findUnique({
      where: { id: parsed.data.postId },
      select: { id: true, authorId: true, isDeleted: true, parentPostId: true },
    });
    if (!post || post.authorId !== meId || post.isDeleted || post.parentPostId) {
      return res.status(400).json({ error: 'Invalid proof post' });
    }

    let completed;
    try {
      completed = await prisma.dare.updateMany({
        where: { id: dare.id, status: 'CLAIMED', claimedById: meId },
        data: { status: 'COMPLETED', completedAt: new Date(), proofPostId: post.id },
      });
    } catch (err) {
      // proofPostId is unique: one post can prove only one dare.
      if ((err as { code?: string }).code === 'P2002') return res.status(409).json({ error: 'Post is already proof for another dare' });
      throw err;
    }
    if (!completed.count) return res.status(409).json({ error: 'Dare is not awaiting proof' });

    await notify(dare.creatorId, 'DARE_COMPLETED', meId, post.id).catch(() => null);
    const updated = await prisma.dare.findUnique({ where: { id: dare.id }, select: DARE_PUBLIC_SELECT });
    res.json({ dare: updated });
  } catch {
    res.status(500).json({ error: 'Request could not be completed' });
  }
});

export default router;
