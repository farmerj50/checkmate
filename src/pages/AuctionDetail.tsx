import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, DoorOpen, Flag, Gavel, Heart, Hourglass, Loader2, Trophy, Users, X } from 'lucide-react';
import toast from 'react-hot-toast';
import AsyncState from '../components/ui/AsyncState';
import AuctionEntranceRequestCard from '../components/AuctionEntranceRequestCard';
import AccountabilityNotice from '../components/AccountabilityNotice';
import { normalizeAssetUrl } from '../utils/helpers';
import {
  AUCTION_LIMITS,
  auctionService,
  type AuctionDetail as AuctionDetailData,
  type AuctionHostBid,
  type AuctionHostView,
} from '../services/auctions';
import { auctionErrorMessage, formatTimeLeft, useNow, usePolling } from '../services/auctions/presentation';
import type { PublicUser } from '../types';

const POLL_MS = 15_000;
const { POOL_BID_CAP, ENTRANCE_CAP, BID_TEXT_MIN, BID_TEXT_MAX } = AUCTION_LIMITS;

export default function AuctionDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const now = useNow();
  const [data, setData] = useState<AuctionDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await auctionService.getAuction(id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { setLoading(true); refresh(); }, [refresh]);
  usePolling(refresh, POLL_MS, [refresh]);

  const auction = data?.auction;
  const open = auction?.status === 'OPEN';

  return (
    <div className="min-h-screen bg-[#050508] pb-24 lg:pl-[220px]">
      <div className="sticky top-0 z-10 bg-[#050508]/90 backdrop-blur-md border-b border-white/5 px-4 py-4 flex items-center gap-3">
        <button onClick={() => navigate('/auctions')} className="p-2 rounded-full bg-white/8 flex-none" aria-label="Back to auctions">
          <ArrowLeft className="w-5 h-5 text-white" />
        </button>
        <span className="text-white font-semibold truncate">
          {auction && data ? (data.viewer.role === 'HOST' ? 'Your auction' : `${auction.host.firstName}'s auction`) : 'Auction'}
        </span>
      </div>

      <div className="px-4 pt-4 max-w-2xl mx-auto">
        <AsyncState
          loading={loading}
          error={error && !data ? error : null}
          empty={!loading && !error && !data}
          emptyMessage="This auction isn't available."
          errorMessage="Couldn't load this auction."
          onRetry={refresh}
        >
          {data && auction && (
            <div className="space-y-5">
              {/* ── Host hero ── */}
              <div className="flex items-center gap-4">
                <ProfileAvatar user={auction.host} size="w-16 h-16" />
                <div className="flex-1 min-w-0">
                  <Link to={`/profile/${auction.host.id}`} className="text-white text-lg font-bold hover:underline">
                    {auction.host.firstName}
                  </Link>
                  <p className="text-white/40 text-sm">{[auction.host.age, auction.host.location].filter(Boolean).join(' · ')}</p>
                  <div className="flex items-center gap-3 mt-1 text-xs text-white/50">
                    {open ? (
                      <>
                        <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {auction.bidCount}/{POOL_BID_CAP + ENTRANCE_CAP} bids</span>
                        <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {formatTimeLeft(auction.closesAt, now)}</span>
                      </>
                    ) : (
                      <span>{auction.status === 'RESOLVED' ? 'Auction ended · picked' : 'Auction ended'}</span>
                    )}
                  </div>
                </div>
              </div>

              {data.viewer.role === 'HOST' && data.host
                ? <HostView auctionId={auction.id} open={open} host={data.host} onChanged={refresh} />
                : <BidderView data={data} onChanged={refresh} />}
            </div>
          )}
        </AsyncState>
      </div>
    </div>
  );
}

// ── Spectator / bidder ────────────────────────────────────────────────────────

function BidderView({ data, onChanged }: { data: AuctionDetailData; onChanged: () => void }) {
  const { auction, viewer } = data;
  const open = auction.status === 'OPEN';
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const length = text.trim().length;
  const admitted = viewer.entranceRequest?.status === 'ACCEPTED';
  const willQueue = viewer.poolFull && !admitted;

  async function submit() {
    setSubmitting(true);
    try {
      const result = await auctionService.placeBid(auction.id, text.trim());
      toast.success(result.placement === 'BID'
        ? 'Your pitch is in!'
        : `All spots are taken — you're #${result.queue.position} in line.`);
      setText('');
      onChanged();
    } catch (err) {
      toast.error(auctionErrorMessage(err, "Couldn't place your bid"));
      onChanged();
    } finally {
      setSubmitting(false);
    }
  }

  async function requestEntrance() {
    setRequesting(true);
    try {
      await auctionService.requestEntrance(auction.id);
      toast.success(`Asked ${auction.host.firstName} to let you in.`);
      onChanged();
    } catch (err) {
      toast.error(auctionErrorMessage(err, "Couldn't send your request"));
    } finally {
      setRequesting(false);
    }
  }

  return (
    <>
      <Outcome data={data} />

      {/* Your own pitch: full text is yours to see. */}
      {viewer.bid && (
        <Panel title="Your pitch">
          <p className="text-white text-sm whitespace-pre-wrap">{viewer.bid.text}</p>
          {viewer.bid.status === 'ACTIVE' && (
            <p className="text-white/40 text-xs mt-2">
              {viewer.bid.source === 'ENTRANCE' ? 'Guest bid · ' : ''}Only {auction.host.firstName} can read this in full.
            </p>
          )}
        </Panel>
      )}

      {viewer.queue?.status === 'WAITING' && (
        <Panel title="You're in line" icon={<Hourglass className="w-4 h-4 text-[#c4b5fd]" />}>
          <p className="text-white/70 text-sm">
            #{viewer.queue.position} in line. When a spot opens, your pitch moves in automatically — nothing to do.
          </p>
          <p className="text-white/40 text-xs mt-2 italic">“{viewer.queue.text}”</p>
        </Panel>
      )}

      {open && viewer.entranceRequest?.status === 'PENDING' && (
        <Panel title="Request sent" icon={<DoorOpen className="w-4 h-4 text-[#c4b5fd]" />}>
          <p className="text-white/70 text-sm">Waiting for {auction.host.firstName} to let you in.</p>
        </Panel>
      )}
      {open && viewer.entranceRequest?.status === 'DENIED' && (
        <Panel title="Not this time">
          <p className="text-white/60 text-sm">{auction.host.firstName} isn't taking guest bids from you on this one.</p>
        </Panel>
      )}

      {/* Your own accountability limit, if that's what's stopping you (the server enforces it too). */}
      {open && viewer.bidRestricted && <AccountabilityNotice context="bid" onChanged={onChanged} />}

      {/* Compose */}
      {viewer.canBid && (
        <Panel title={admitted ? "You're in — pitch your date" : 'Pitch a date'}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, BID_TEXT_MAX))}
            rows={4}
            placeholder="Where would you go, what would you do? Make it specific."
            className="w-full bg-black/30 border border-white/10 rounded-xl p-3 text-white text-sm placeholder-white/30 focus:outline-none focus:border-[#ff4d8d]/40 resize-none"
          />
          <div className="flex items-center justify-between mt-2 text-xs">
            <span className="text-white/40">No money or gifts — just the plan.</span>
            <span className={length < BID_TEXT_MIN ? 'text-white/30' : 'text-white/50'}>{text.length}/{BID_TEXT_MAX}</span>
          </div>
          {willQueue && (
            <p className="text-amber-300/80 text-xs mt-2">
              All {POOL_BID_CAP} spots are taken. You'll join the line and move in automatically when one opens.
            </p>
          )}
          <button
            onClick={submit}
            disabled={submitting || length < BID_TEXT_MIN}
            className="mt-3 w-full py-2.5 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {willQueue ? 'Join the line' : 'Place bid'}
          </button>
        </Panel>
      )}

      {viewer.canRequestEntrance && (
        <Panel title="Outside their usual filters" icon={<DoorOpen className="w-4 h-4 text-[#c4b5fd]" />}>
          <p className="text-white/60 text-sm">
            {auction.host.firstName} can let up to {ENTRANCE_CAP} people in from outside their filters. Ask, and if they say
            yes, you can pitch a date.
          </p>
          {viewer.entranceSeatsFull && (
            <p className="text-amber-300/80 text-xs mt-2">All guest spots are taken right now. You can still ask — you'll be next if one frees up.</p>
          )}
          <button
            onClick={requestEntrance}
            disabled={requesting}
            className="mt-3 px-4 py-2 rounded-full bg-white/10 border border-white/15 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            {requesting && <Loader2 className="w-4 h-4 animate-spin" />} Request to join
          </button>
        </Panel>
      )}

      {/* Public teasers */}
      {open && (
        <Panel title="Latest pitches">
          {auction.teasers.length === 0 ? (
            <p className="text-white/30 text-sm">No bids yet. Be the first.</p>
          ) : (
            <ul className="space-y-2">
              {auction.teasers.map((t) => (
                <li key={t.id} className="text-white/70 text-sm italic">“{t.teaser}”</li>
              ))}
            </ul>
          )}
          <p className="text-white/30 text-[11px] mt-3">Only {auction.host.firstName} sees pitches in full.</p>
        </Panel>
      )}
    </>
  );
}

/** Quiet, no-reveal outcome for a bidder: never shows who won or what they said. */
function Outcome({ data }: { data: AuctionDetailData }) {
  const { auction, viewer } = data;
  if (viewer.bid?.status === 'WON') {
    return (
      <div className="p-4 rounded-2xl bg-gradient-to-r from-[#ff4d8d]/20 to-[#8b5cf6]/20 border border-[#ff4d8d]/30">
        <div className="flex items-center gap-2 text-white font-semibold"><Trophy className="w-5 h-5 text-amber-300" /> {auction.host.firstName} picked your plan!</div>
        <p className="text-white/70 text-sm mt-1">You're matched — say hi and lock in the date.</p>
        <Link to="/matches" className="inline-block mt-3 px-4 py-2 rounded-full bg-white text-[#050508] text-sm font-semibold">Go to matches</Link>
      </div>
    );
  }
  if (auction.status !== 'OPEN') {
    return (
      <Panel title="This auction has wrapped up">
        <p className="text-white/60 text-sm">
          {viewer.bid || viewer.queue ? "Your plan wasn't picked this time. Plenty more auctions to come." : 'Thanks for stopping by.'}
        </p>
      </Panel>
    );
  }
  if (viewer.bid?.status === 'REJECTED') {
    return (
      <Panel title="Not this time">
        <p className="text-white/60 text-sm">{auction.host.firstName} passed on this pitch. No hard feelings — try another auction.</p>
      </Panel>
    );
  }
  return null;
}

// ── Host ──────────────────────────────────────────────────────────────────────

function HostView({ auctionId, open, host, onChanged }: { auctionId: string; open: boolean; host: AuctionHostView; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: 'pick' | 'report' } | null>(null);
  const seatsFull = host.entranceSeatsUsed >= ENTRANCE_CAP;
  const active = host.bids.filter((b) => b.status === 'ACTIVE');
  const winner = host.bids.find((b) => b.id === host.winningBidId);

  async function run(key: string, fn: () => Promise<string | void>, fallback: string) {
    setBusy(key);
    try {
      const msg = await fn();
      if (msg) toast.success(msg);
    } catch (err) {
      toast.error(auctionErrorMessage(err, fallback));
    } finally {
      setBusy(null);
      setConfirm(null);
      onChanged();
    }
  }

  const reject = (bid: AuctionHostBid) => run(bid.id, async () => {
    const r = await auctionService.rejectBid(auctionId, bid.id);
    if (r.promoted) return 'Removed. The next person in line moved in.';
    if (r.admitted) return 'Removed. The next guest request was let in.';
    return 'Removed.';
  }, "Couldn't remove that bid");

  const report = (bid: AuctionHostBid) => run(bid.id, async () => {
    await auctionService.reportBid(auctionId, bid.id, 'Offered money or gifts in a date auction bid');
    return 'Reported. Thanks — we\'ll take a look. You can also remove the bid.';
  }, "Couldn't send the report");

  const pick = (bid: AuctionHostBid) => run(bid.id, async () => {
    await auctionService.selectWinner(auctionId, bid.id);
    return `It's a match with ${bid.bidder.firstName}! 💕`;
  }, "Couldn't pick that bid");

  const respond = (requestId: string, action: 'accept' | 'deny') => run(requestId, async () => {
    await auctionService.respondToEntrance(auctionId, requestId, action);
    return action === 'accept' ? "Let in. They'll get a notification to pitch." : 'Request declined.';
  }, "Couldn't update that request");

  if (!open) {
    return (
      <Panel title="Your auction has wrapped up" icon={<Gavel className="w-4 h-4 text-[#ff4d8d]" />}>
        {winner ? (
          <>
            <p className="text-white/70 text-sm">You picked {winner.bidder.firstName}'s plan:</p>
            <p className="text-white text-sm italic mt-2">“{winner.text}”</p>
            <Link to="/matches" className="inline-block mt-3 px-4 py-2 rounded-full bg-white text-[#050508] text-sm font-semibold">Go to matches</Link>
          </>
        ) : (
          <p className="text-white/60 text-sm">Time ran out before you picked anyone. You can go again after a short break.</p>
        )}
      </Panel>
    );
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Pool" value={`${host.poolActive}/${POOL_BID_CAP}`} />
        <Stat label="Guest spots" value={`${host.entranceSeatsUsed}/${ENTRANCE_CAP}`} />
        <Stat label="In line" value={String(host.queueCount)} />
      </div>

      {host.entranceRequests.length > 0 && (
        <Panel title="Asking to join" icon={<DoorOpen className="w-4 h-4 text-[#c4b5fd]" />}>
          <p className="text-white/40 text-xs mb-3">Outside your usual filters. Let in up to {ENTRANCE_CAP}.</p>
          <div className="space-y-2">
            {host.entranceRequests.map((r) => (
              <AuctionEntranceRequestCard
                key={r.id}
                request={r}
                seatsFull={seatsFull}
                busy={busy === r.id}
                onAccept={() => respond(r.id, 'accept')}
                onDeny={() => respond(r.id, 'deny')}
              />
            ))}
          </div>
        </Panel>
      )}

      <Panel title={`Date plans (${active.length})`} icon={<Heart className="w-4 h-4 text-[#ff4d8d]" />}>
        {active.length === 0 ? (
          <p className="text-white/30 text-sm">No bids yet. They'll show up here as they come in.</p>
        ) : (
          <div className="space-y-3">
            {active.map((bid) => {
              const isBusy = busy === bid.id;
              const confirming = confirm?.id === bid.id ? confirm.action : null;
              return (
                <div key={bid.id} className="p-3 rounded-2xl bg-white/[0.04] border border-white/8">
                  <div className="flex items-center gap-3">
                    <Link to={`/profile/${bid.bidder.id}`}><ProfileAvatar user={bid.bidder} size="w-9 h-9" /></Link>
                    <div className="flex-1 min-w-0">
                      <Link to={`/profile/${bid.bidder.id}`} className="text-white text-sm font-semibold hover:underline">{bid.bidder.firstName}</Link>
                      <p className="text-white/40 text-xs">{[bid.bidder.age, bid.bidder.location].filter(Boolean).join(' · ')}</p>
                    </div>
                    {bid.source === 'ENTRANCE' && (
                      <span className="px-2 py-0.5 rounded-full bg-[#8b5cf6]/15 text-[#c4b5fd] text-[10px] font-semibold">Guest</span>
                    )}
                  </div>
                  <p className="text-white text-sm mt-2 whitespace-pre-wrap">{bid.text}</p>

                  <div className="flex items-center gap-2 mt-3">
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 text-white/50 animate-spin" />
                    ) : confirming ? (
                      <>
                        <button
                          onClick={() => (confirming === 'pick' ? pick(bid) : report(bid))}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold ${confirming === 'pick' ? 'bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white' : 'bg-red-500/20 text-red-300'}`}
                        >
                          {confirming === 'pick' ? `Yes, match with ${bid.bidder.firstName}` : 'Report money/gift offer'}
                        </button>
                        <button onClick={() => setConfirm(null)} className="px-2 py-1.5 text-white/50 text-xs">Cancel</button>
                        {confirming === 'pick' && <span className="text-white/30 text-[11px]">Ends your auction</span>}
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => setConfirm({ id: bid.id, action: 'pick' })}
                          disabled={!!busy}
                          className="px-3 py-1.5 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-xs font-semibold disabled:opacity-40"
                        >
                          Pick this one
                        </button>
                        <button
                          onClick={() => reject(bid)}
                          disabled={!!busy}
                          className="px-3 py-1.5 rounded-full bg-white/8 text-white/70 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                        >
                          <X className="w-3.5 h-3.5" /> Remove
                        </button>
                        <button
                          onClick={() => setConfirm({ id: bid.id, action: 'report' })}
                          disabled={!!busy}
                          aria-label="Report this bid"
                          className="ml-auto p-1.5 rounded-full text-white/30 hover:text-red-300 disabled:opacity-40"
                        >
                          <Flag className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-white/30 text-[11px] mt-3">
          Removing a bid frees its spot — the next person in line moves in automatically.
        </p>
      </Panel>
    </>
  );
}

// ── Bits ──────────────────────────────────────────────────────────────────────

function Panel({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="p-4 rounded-2xl bg-white/[0.03] border border-white/8">
      <h2 className="flex items-center gap-2 text-white text-sm font-semibold mb-2">{icon}{title}</h2>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-3 rounded-2xl bg-white/[0.04] border border-white/8 text-center">
      <p className="text-white text-lg font-bold">{value}</p>
      <p className="text-white/40 text-[11px]">{label}</p>
    </div>
  );
}

function ProfileAvatar({ user, size }: { user: PublicUser; size: string }) {
  const src = normalizeAssetUrl(user.profilePictures?.[0]);
  return (
    <div className={`${size} flex-none rounded-full bg-white/10 overflow-hidden flex items-center justify-center text-white/60 font-semibold`}>
      {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : user.firstName.charAt(0)}
    </div>
  );
}
