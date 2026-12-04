import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock, Gavel, Loader2, Sparkles, Users } from 'lucide-react';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import AsyncState from '../components/ui/AsyncState';
import AccountabilityNotice from '../components/AccountabilityNotice';
import { normalizeAssetUrl } from '../utils/helpers';
import { AUCTION_LIMITS, auctionService, type DateAuctionSummary, type MyAuctions } from '../services/auctions';
import { auctionErrorMessage, formatTimeLeft, PARTICIPATION_LABELS, useNow, usePolling } from '../services/auctions/presentation';

const MAX_BIDS = AUCTION_LIMITS.POOL_BID_CAP + AUCTION_LIMITS.ENTRANCE_CAP;
const POLL_MS = 20_000;

export default function Auctions() {
  const navigate = useNavigate();
  const now = useNow();
  const [auctions, setAuctions] = useState<DateAuctionSummary[]>([]);
  const [mine, setMine] = useState<MyAuctions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [opening, setOpening] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Silent refresh: polling never flips the page back to a spinner.
  const refresh = useCallback(async () => {
    try {
      const [list, me] = await Promise.all([auctionService.listActive(), auctionService.getMine()]);
      setAuctions(list);
      setMine(me);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  usePolling(refresh, POLL_MS);

  async function optIn() {
    setOpening(true);
    try {
      const auction = await auctionService.openAuction();
      toast.success("You're live! Bids are rolling in for the next 24 hours.");
      navigate(`/auctions/${auction.id}`);
    } catch (err) {
      toast.error(auctionErrorMessage(err, "Couldn't start your auction"));
      refresh();
    } finally {
      setOpening(false);
      setConfirmOpen(false);
    }
  }

  const others = auctions.filter((a) => a.id !== mine?.hosting?.id);

  return (
    <div className="min-h-screen bg-[#050508] pb-24 lg:pl-[220px]">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-[#050508]/95 backdrop-blur-xl border-b border-white/6 px-4 py-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#ff4d8d]/15 flex items-center justify-center">
            <Gavel className="w-4 h-4 text-[#ff4d8d]" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white leading-tight">Date Auctions</h1>
            <p className="text-white/40 text-xs">Pitch a date plan. They pick one. No money, no gifts — just ideas.</p>
          </div>
        </div>
      </div>

      <div className="px-4 pt-4 max-w-3xl mx-auto space-y-6">
        <AsyncState loading={loading} error={error && !mine ? error : null} errorMessage="Couldn't load auctions." onRetry={refresh}>
          {/* ── Your day ── */}
          {mine && (
            <section>
              {mine.hosting ? (
                <Link
                  to={`/auctions/${mine.hosting.id}`}
                  className="block p-4 rounded-2xl bg-gradient-to-r from-[#ff4d8d]/20 to-[#8b5cf6]/20 border border-[#ff4d8d]/30"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="relative flex w-2.5 h-2.5">
                        <span className="absolute inline-flex w-full h-full rounded-full bg-[#ff4d8d] opacity-75 animate-ping" />
                        <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-[#ff4d8d]" />
                      </span>
                      <span className="text-white font-semibold">You're live today</span>
                    </div>
                    <span className="text-white/60 text-xs">{formatTimeLeft(mine.hosting.closesAt, now)}</span>
                  </div>
                  <p className="text-white/70 text-sm mt-2">
                    {mine.hosting.bidCount === 0
                      ? 'No bids yet — they usually start within the hour.'
                      : `${mine.hosting.bidCount} date ${mine.hosting.bidCount === 1 ? 'plan' : 'plans'} waiting for you. Tap to review.`}
                  </p>
                </Link>
              ) : (
                <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/8">
                  <div className="flex items-start gap-3">
                    <Sparkles className="w-5 h-5 text-[#ff4d8d] flex-none mt-0.5" />
                    <div className="flex-1">
                      <p className="text-white font-semibold">Get auctioned for a day</p>
                      <p className="text-white/50 text-sm mt-1">
                        For 24 hours, people pitch you date plans. You see every pitch in full, remove any you don't
                        like, and pick one — that person becomes a match.
                      </p>
                      {mine.canOpen ? (
                        confirmOpen ? (
                          <div className="flex items-center gap-2 mt-3">
                            <button
                              onClick={optIn}
                              disabled={opening}
                              className="px-4 py-2 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-60"
                            >
                              {opening && <Loader2 className="w-4 h-4 animate-spin" />} Start my 24 hours
                            </button>
                            <button onClick={() => setConfirmOpen(false)} className="px-3 py-2 text-white/50 text-sm">
                              Not now
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmOpen(true)}
                            className="mt-3 px-4 py-2 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-semibold"
                          >
                            I'm in today
                          </button>
                        )
                      ) : (
                        <p className="text-white/40 text-xs mt-3">
                          {mine.blockedReason === 'COOLDOWN' && mine.cooldownEndsAt
                            ? `You can go again ${new Date(mine.cooldownEndsAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}.`
                            : mine.blockedReason === 'AUCTIONS_FULL'
                              ? "Today's auctions are full. Check back later."
                              : null}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {mine.accountabilityTier !== 'NONE' && (
                <div className="mt-3"><AccountabilityNotice context="host" onChanged={refresh} /></div>
              )}
            </section>
          )}

          {/* ── Auctions you're in ── */}
          {mine && mine.participating.length > 0 && (
            <section>
              <h2 className="text-white/50 text-xs font-semibold uppercase tracking-wider mb-2">You're in</h2>
              <div className="space-y-2">
                {mine.participating.map(({ auction, myStatus }) => (
                  <Link
                    key={auction.id}
                    to={`/auctions/${auction.id}`}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/8 hover:bg-white/[0.06]"
                  >
                    <Avatar auction={auction} size="w-10 h-10" />
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-semibold truncate">{auction.host.firstName}'s auction</p>
                      <p className="text-white/40 text-xs">{formatTimeLeft(auction.closesAt, now)}</p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-[#8b5cf6]/15 text-[#c4b5fd] text-[11px] font-semibold whitespace-nowrap">
                      {PARTICIPATION_LABELS[myStatus]}
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* ── Live now ── */}
          <section>
            <h2 className="text-white/50 text-xs font-semibold uppercase tracking-wider mb-2">Live now</h2>
            {others.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Gavel className="w-6 h-6 text-white/20" />
                <p className="text-white/30 text-sm">No one's up today yet. Be the first?</p>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {others.map((a, i) => (
                  <motion.div key={a.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                    <AuctionCard auction={a} now={now} />
                  </motion.div>
                ))}
              </div>
            )}
          </section>
        </AsyncState>
      </div>
    </div>
  );
}

function Avatar({ auction, size }: { auction: DateAuctionSummary; size: string }) {
  const src = normalizeAssetUrl(auction.host.profilePictures?.[0]);
  return (
    <div className={`${size} flex-none rounded-full bg-white/10 overflow-hidden flex items-center justify-center text-white/60 font-semibold`}>
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : auction.host.firstName.charAt(0)}
    </div>
  );
}

function AuctionCard({ auction, now }: { auction: DateAuctionSummary; now: number }) {
  const { host } = auction;
  const details = [host.age, host.location].filter(Boolean).join(' · ');
  return (
    <Link
      to={`/auctions/${auction.id}`}
      className="block h-full p-4 rounded-2xl bg-white/[0.04] border border-white/8 hover:bg-white/[0.06] transition-colors"
    >
      <div className="flex items-center gap-3">
        <Avatar auction={auction} size="w-12 h-12" />
        <div className="flex-1 min-w-0">
          <p className="text-white font-semibold truncate">{host.firstName}</p>
          {details && <p className="text-white/40 text-xs truncate">{details}</p>}
        </div>
      </div>

      <div className="flex items-center gap-3 mt-3 text-xs text-white/50">
        <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {auction.bidCount}/{MAX_BIDS} bids</span>
        <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {formatTimeLeft(auction.closesAt, now)}</span>
      </div>

      {auction.teasers.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {auction.teasers.map((t) => (
            <li key={t.id} className="text-white/70 text-sm italic truncate">“{t.teaser}”</li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-white/30 text-sm">No bids yet.</p>
      )}
    </Link>
  );
}
