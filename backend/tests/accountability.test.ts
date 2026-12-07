import { describe, expect, it } from 'vitest';
import {
  accountabilityReviewerUids,
  assertAccountabilityReviewConfigured,
  tierForCount,
  TIER_LIMITS,
} from '../src/lib/accountability';
import { resolveOutcome } from '../src/lib/dateConfirmations';

describe('resolveOutcome — who gets the record', () => {
  it('both yes → CONFIRMED_BOTH, nobody penalized', () => {
    expect(resolveOutcome(true, true, false)).toEqual({ status: 'CONFIRMED_BOTH', reported: null });
  });
  it('host says NO, bidder says yes → record against the BIDDER (host is the reporter)', () => {
    expect(resolveOutcome(false, true, false)).toEqual({ status: 'NO_SHOW_REPORTED', reported: 'bidder' });
  });
  it('bidder says NO, host says yes → record against the HOST (bidder is the reporter)', () => {
    expect(resolveOutcome(true, false, false)).toEqual({ status: 'NO_SHOW_REPORTED', reported: 'host' });
  });
  it('both no → SILENT (neutral, not mutual guilt)', () => {
    expect(resolveOutcome(false, false, false)).toEqual({ status: 'SILENT', reported: null });
  });
  it('one answer while the window is open → still PENDING', () => {
    for (const a of [true, false]) {
      expect(resolveOutcome(a, null, false).status).toBe('PENDING');
      expect(resolveOutcome(null, a, false).status).toBe('PENDING');
    }
    expect(resolveOutcome(null, null, false).status).toBe('PENDING');
  });
  it('window closed: "no" + silence → record against the silent party', () => {
    expect(resolveOutcome(false, null, true)).toEqual({ status: 'NO_SHOW_REPORTED', reported: 'bidder' });
    expect(resolveOutcome(null, false, true)).toEqual({ status: 'NO_SHOW_REPORTED', reported: 'host' });
  });
  it('window closed: "yes" + silence, or nobody answered → SILENT', () => {
    expect(resolveOutcome(true, null, true)).toEqual({ status: 'SILENT', reported: null });
    expect(resolveOutcome(null, true, true)).toEqual({ status: 'SILENT', reported: null });
    expect(resolveOutcome(null, null, true)).toEqual({ status: 'SILENT', reported: null });
  });
  it('the reporter is never the reported party', () => {
    const cases: [boolean | null, boolean | null][] = [[false, true], [true, false], [false, null], [null, false]];
    for (const [h, b] of cases) {
      const { reported } = resolveOutcome(h, b, true);
      const reporter = h === false ? 'host' : 'bidder';
      expect(reported).not.toBe(reporter);
    }
  });
});

describe('tiers', () => {
  it('maps active record counts to tiers', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(tierForCount)).toEqual([
      'NONE', 'REDUCED_CAPACITY', 'REDUCED_CAPACITY', 'HOSTING_BLOCKED', 'HOSTING_BLOCKED', 'ESCALATED', 'ESCALATED',
    ]);
  });
  it('graduates restrictions: one bid until ESCALATED, which allows none', () => {
    expect(TIER_LIMITS.NONE).toEqual({ canHost: true, maxActiveBids: null, hostCooldownDays: null });
    expect(TIER_LIMITS.REDUCED_CAPACITY).toEqual({ canHost: true, maxActiveBids: 1, hostCooldownDays: 14 });
    expect(TIER_LIMITS.HOSTING_BLOCKED).toMatchObject({ canHost: false, maxActiveBids: 1 });
    expect(TIER_LIMITS.ESCALATED).toMatchObject({ canHost: false, maxActiveBids: 0 });
  });
});

describe('accountability reviewer configuration', () => {
  it('trims and de-duplicates configured Firebase UIDs', () => {
    expect([...accountabilityReviewerUids(' reviewer-a,reviewer-b, reviewer-a ,, ')])
      .toEqual(['reviewer-a', 'reviewer-b']);
  });

  it('requires a reviewer in production', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousReviewers = process.env.ACCOUNTABILITY_REVIEWER_UIDS;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ACCOUNTABILITY_REVIEWER_UIDS;
      expect(() => assertAccountabilityReviewConfigured()).toThrow(/ACCOUNTABILITY_REVIEWER_UIDS/);
      process.env.ACCOUNTABILITY_REVIEWER_UIDS = 'reviewer-a';
      expect(() => assertAccountabilityReviewConfigured()).not.toThrow();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousReviewers === undefined) delete process.env.ACCOUNTABILITY_REVIEWER_UIDS;
      else process.env.ACCOUNTABILITY_REVIEWER_UIDS = previousReviewers;
    }
  });
});
