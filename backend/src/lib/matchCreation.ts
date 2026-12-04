import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma';
import { publicProfileSelect } from './profiles';
import { notifyNewMatch } from './notifications';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Create (or reactivate) the Match between two users. Shared by the swipe
 * flow in routes/matches.ts and the date-auction winner selection, so there
 * is a single place that knows how a match row is written.
 */
export function upsertMatch(userAId: string, userBId: string, db: Db = prisma) {
  const [u1, u2] = [userAId, userBId].sort();
  return db.match.upsert({
    where: { user1Id_user2Id: { user1Id: u1, user2Id: u2 } },
    update: { isActive: true },
    create: { user1Id: u1, user2Id: u2 },
    include: { user1: { select: publicProfileSelect }, user2: { select: publicProfileSelect } },
  });
}

/**
 * The swipe flow's "it's a match" side effects: fire-and-forget push to both
 * users plus a NEW_MATCH bell notification for each.
 */
export function announceMatch(
  match: { id: string; user1Id: string; user1: { firstName: string }; user2: { firstName: string } },
  actor: { id: string; firstName: string },
  otherUserId: string,
) {
  notifyNewMatch(otherUserId, actor.firstName).catch(() => {});
  notifyNewMatch(actor.id, match.user1Id === actor.id ? match.user2.firstName : match.user1.firstName).catch(() => {});

  prisma.notification.createMany({
    data: [
      { userId: otherUserId, type: 'NEW_MATCH', actorId: actor.id,    matchId: match.id },
      { userId: actor.id,    type: 'NEW_MATCH', actorId: otherUserId, matchId: match.id },
    ],
  }).catch(() => {});
}
