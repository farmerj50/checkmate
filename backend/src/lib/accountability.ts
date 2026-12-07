import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma';

/**
 * No-show accountability. The tier is never stored: it's computed on read from
 * the user's NoShowRecords that are neither expired (60-day decay) nor
 * disputed, so it reflects a recent pattern rather than a permanent mark.
 */
export type AccountabilityTier = 'NONE' | 'REDUCED_CAPACITY' | 'HOSTING_BLOCKED' | 'ESCALATED';

export const NO_SHOW_DECAY_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

type Db = PrismaClient | Prisma.TransactionClient;

export interface TierLimits {
  canHost: boolean;
  /** null = unlimited; otherwise the max active bids + queued entries across all open auctions. */
  maxActiveBids: number | null;
  /** Overrides the normal hosting cooldown (days after your last auction ends). null = normal cooldown. */
  hostCooldownDays: number | null;
}

export const TIER_LIMITS: Record<AccountabilityTier, TierLimits> = {
  NONE:             { canHost: true,  maxActiveBids: null, hostCooldownDays: null },
  REDUCED_CAPACITY: { canHost: true,  maxActiveBids: 1,    hostCooldownDays: 14 },
  HOSTING_BLOCKED:  { canHost: false, maxActiveBids: 1,    hostCooldownDays: null },
  ESCALATED:        { canHost: false, maxActiveBids: 0,    hostCooldownDays: null },
};

export function tierForCount(activeRecords: number): AccountabilityTier {
  if (activeRecords >= 5) return 'ESCALATED';
  if (activeRecords >= 3) return 'HOSTING_BLOCKED';
  if (activeRecords >= 1) return 'REDUCED_CAPACITY';
  return 'NONE';
}

export const TIER_RANK: Record<AccountabilityTier, number> = {
  NONE: 0, REDUCED_CAPACITY: 1, HOSTING_BLOCKED: 2, ESCALATED: 3,
};

export function noShowExpiry(createdAt: Date): Date {
  return new Date(createdAt.getTime() + NO_SHOW_DECAY_DAYS * DAY_MS);
}

/** The rows that count toward a user's tier right now. */
export function activeRecordWhere(userId: string, now = new Date()): Prisma.NoShowRecordWhereInput {
  return { reportedUserId: userId, disputeStatus: { not: 'APPROVED' }, expiresAt: { gt: now } };
}

export interface AccountabilityStatus {
  tier: AccountabilityTier;
  activeRecordCount: number;
  earliestExpiresAt: string | null;
}

export async function getAccountabilityStatus(userId: string, db: Db = prisma, now = new Date()): Promise<AccountabilityStatus> {
  const rows = await db.noShowRecord.findMany({
    where: activeRecordWhere(userId, now), select: { expiresAt: true }, orderBy: { expiresAt: 'asc' },
  });
  return {
    tier: tierForCount(rows.length),
    activeRecordCount: rows.length,
    earliestExpiresAt: rows[0]?.expiresAt.toISOString() ?? null,
  };
}

export async function getAccountabilityTier(userId: string, db: Db = prisma, now = new Date()): Promise<AccountabilityTier> {
  return tierForCount(await db.noShowRecord.count({ where: activeRecordWhere(userId, now) }));
}

/** Plain-language summary used in 403 bodies, so the client can show *why* without another request. */
export function restrictionMessage(tier: AccountabilityTier, action: 'host' | 'bid'): string {
  if (tier === 'ESCALATED') {
    return 'Your account is paused from date auctions while recent missed dates are reviewed. Records expire after 60 days, and you can dispute any that are wrong.';
  }
  if (action === 'host') {
    return "You can't host an auction right now because of recent missed dates. Records expire after 60 days, and you can dispute any that are wrong.";
  }
  return 'Because of a recent missed date, you can have one bid in at a time. Records expire after 60 days, and you can dispute any that are wrong.';
}

export const ACCOUNTABILITY_PATH = '/api/users/me/accountability';

export function accountabilityReviewerUids(value = process.env.ACCOUNTABILITY_REVIEWER_UIDS): Set<string> {
  return new Set((value ?? '').split(',').map((uid) => uid.trim()).filter(Boolean));
}

export function canReviewDisputes(uid: string): boolean {
  return accountabilityReviewerUids().has(uid);
}

/** Prevent production from accepting disputes that nobody is able to resolve. */
export function assertAccountabilityReviewConfigured() {
  if (process.env.NODE_ENV === 'production' && accountabilityReviewerUids().size === 0) {
    throw new Error('ACCOUNTABILITY_REVIEWER_UIDS must contain at least one Firebase UID in production');
  }
}
