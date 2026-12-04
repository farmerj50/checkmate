import { useEffect, useState } from 'react';
import { errorField, errorMessage } from '../../utils/errors';
import type { AuctionErrorCode, ParticipationStatus } from './types';

/** "5h 12m left", "4m 09s left", "Closing…" — the live-event countdown. */
export function formatTimeLeft(closesAt: string, now: number): string {
  const ms = new Date(closesAt).getTime() - now;
  if (ms <= 0) return 'Closing…';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s left`;
}

/** A clock that re-renders the caller every `intervalMs`. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Re-run `fn` every `intervalMs` while the tab is visible. */
export function usePolling(fn: () => void, intervalMs: number, deps: unknown[] = []) {
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') fn();
    }, intervalMs);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, ...deps]);
}

export const PARTICIPATION_LABELS: Record<ParticipationStatus, string> = {
  BID_ACTIVE: 'Your bid is in',
  QUEUED: 'In line',
  ENTRANCE_PENDING: 'Asked to join',
  ENTRANCE_ACCEPTED: "You're in — pitch your date",
};

const CODE_MESSAGES: Partial<Record<AuctionErrorCode, string>> = {
  ALREADY_HOSTING: "You're already being auctioned today.",
  COOLDOWN: 'You need a short break before going again.',
  AUCTIONS_FULL: "Today's auctions are full. Try again later.",
  ALREADY_BID: "You've already pitched a date here.",
  ENTRANCE_REQUIRED: "You're outside their usual filters. Ask to join first.",
  ENTRANCE_FULL: 'All 3 guest spots are taken right now.',
  ALREADY_REQUESTED: "You've already asked to join.",
  ALREADY_ELIGIBLE: "You don't need to ask — you can bid directly.",
  // ACCOUNTABILITY_RESTRICTED is deliberately absent: the server's message says exactly what's limited and why.
  ALREADY_RESPONDED: "You've already answered.",
  ALREADY_RESOLVED: 'This has already been settled.',
  WINDOW_CLOSED: 'The time to answer has passed.',
  ALREADY_DISPUTED: "You've already disputed this one.",
};

/** Friendly copy for a failed auction call: known codes first, then the server's message. */
export function auctionErrorMessage(err: unknown, fallback: string): string {
  const code = errorField(err, 'code');
  const known = typeof code === 'string' ? CODE_MESSAGES[code as AuctionErrorCode] : undefined;
  if (known) return known;
  return errorMessage(err, fallback);
}
