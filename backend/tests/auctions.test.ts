import { describe, expect, it } from 'vitest';
import { bidTeaser, isPoolEligible, TEASER_LENGTH } from '../src/lib/auctions';

const base = {
  dateOfBirth: new Date(Date.UTC(1990, 0, 1)), gender: 'OTHER' as const, lookingFor: 'FRIENDSHIP' as const,
  ageRangeMin: 18, ageRangeMax: 99, maxDistance: 50, lat: null as number | null, lng: null as number | null,
};
const host = { ...base, id: 'host' };
const user = (over: Partial<typeof base> & { id?: string } = {}) => ({ ...base, id: 'bidder', ...over });

describe('bidTeaser', () => {
  it('truncates to TEASER_LENGTH characters plus an ellipsis', () => {
    const t = bidTeaser('Sunset kayak tour, then I cook you my grandmother\'s secret lasagna recipe');
    expect(t.endsWith('…')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(TEASER_LENGTH + 1);
    expect(t).not.toContain('lasagna');
  });
  it('leaves short text alone and collapses whitespace', () => {
    expect(bidTeaser('  Coffee   and a walk ')).toBe('Coffee and a walk');
  });
});

describe('isPoolEligible (host filters via matching.ts passesFilters)', () => {
  it('accepts someone inside the host filters', () => {
    expect(isPoolEligible(host, user())).toBe(true);
  });
  it('rejects the host themselves', () => {
    expect(isPoolEligible(host, { ...host })).toBe(false);
  });
  it("applies the HOST's age range, not the bidder's", () => {
    expect(isPoolEligible({ ...host, ageRangeMax: 30 }, user())).toBe(false);
    expect(isPoolEligible(host, user({ ageRangeMax: 20 }))).toBe(true);
  });
  it("applies the host's distance limit when both have coordinates", () => {
    const nyc = { lat: 40.71, lng: -74.0 };
    const la = { lat: 34.05, lng: -118.24 };
    expect(isPoolEligible({ ...host, ...nyc }, user(la))).toBe(false);
    expect(isPoolEligible({ ...host, ...nyc }, user({ lat: 40.73, lng: -73.99 }))).toBe(true);
  });
  it('uses the Discover fallback distance when coordinates are missing', () => {
    expect(isPoolEligible({ ...host, maxDistance: 10 }, user())).toBe(true);
  });
  it("applies the host's gender filter for RELATIONSHIP intent", () => {
    const relHost = { ...host, gender: 'MALE' as const, lookingFor: 'RELATIONSHIP' as const };
    expect(isPoolEligible(relHost, user({ gender: 'MALE' as never }))).toBe(false);
    expect(isPoolEligible(relHost, user({ gender: 'FEMALE' as never }))).toBe(true);
  });
});
