import type { User } from '@prisma/client';
import { haversineKm, passesFilters } from './matching';

/** Spectator teaser: first N characters of a bid, computed server-side so full text never ships. */
export const TEASER_LENGTH = 40;

export function bidTeaser(text: string, length = TEASER_LENGTH): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= length) return clean;
  return `${clean.slice(0, length).trimEnd()}…`;
}

type FilterUser = Pick<User,
  'id' | 'dateOfBirth' | 'gender' | 'lookingFor' | 'ageRangeMin' | 'ageRangeMax' | 'maxDistance' | 'lat' | 'lng'>;

/**
 * Can `bidder` bid directly (the pool) on `host`'s auction? Exactly the test
 * Discover applies when deciding whether `bidder` is a candidate for `host`:
 * matching.ts's passesFilters with the host's filters, using the same distance
 * fallback as the Discover route when either side has no coordinates yet.
 * Block/visibility rules are applied separately by the caller's query.
 */
export function isPoolEligible(host: FilterUser, bidder: FilterUser): boolean {
  if (host.id === bidder.id) return false;
  const distanceKm =
    host.lat != null && host.lng != null && bidder.lat != null && bidder.lng != null
      ? haversineKm(host.lat, host.lng, bidder.lat, bidder.lng)
      : host.maxDistance * 0.5;
  // passesFilters only reads the fields above; the cast keeps its full-User signature untouched.
  return passesFilters(host as User, bidder as User, distanceKm);
}
