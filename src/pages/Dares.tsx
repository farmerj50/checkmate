import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Flame, Loader2, Plus, Video } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import toast from 'react-hot-toast';
import { dareService, type Dare } from '../services/dares';
import { errorField, errorMessage } from '../utils/errors';
import CreateDareModal from '../components/CreateDareModal';

export default function Dares() {
  const navigate = useNavigate();
  const loaderRef = useRef<HTMLDivElement>(null);

  const [dares, setDares] = useState<Dare[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [composerOpen, setComposerOpen] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  // Same cursor-pagination pattern as HomeFeed.
  const fetchFeed = useCallback(async (cur?: string) => {
    try {
      setLoadError(null);
      const { items, nextCursor } = await dareService.getFeed(cur);
      if (cur) setDares((prev) => [...prev, ...items]);
      else setDares(items);
      setCursor(nextCursor);
      setHasMore(!!nextCursor && items.length > 0);
    } catch (err) {
      setLoadError(err instanceof Error ? err : new Error(String(err)));
    }
  }, []);

  useEffect(() => {
    fetchFeed().finally(() => setLoading(false));
  }, [fetchFeed]);

  useEffect(() => {
    const el = loaderRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMore && !loadingMore) {
          setLoadingMore(true);
          fetchFeed(cursor ?? undefined).finally(() => setLoadingMore(false));
        }
      },
      { threshold: 0.1 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [cursor, hasMore, loadingMore, fetchFeed]);

  async function claim(dare: Dare) {
    if (claimingId) return;
    setClaimingId(dare.id);
    try {
      const updated = await dareService.claim(dare.id);
      setDares((prev) => prev.map((d) => (d.id === dare.id ? updated : d)));
      toast.success("It's on. Post your proof when you've done it.");
    } catch (err) {
      if (errorField(err, 'status') === 409) {
        toast('Someone beat you to it');
        setDares((prev) => prev.filter((d) => d.id !== dare.id));
      } else {
        toast.error(errorMessage(err, 'Could not claim dare'));
      }
    } finally {
      setClaimingId(null);
    }
  }

  function postProof(dare: Dare) {
    navigate('/create', { state: { dareId: dare.id, dareText: dare.text } });
  }

  const claimed = dares.filter((d) => d.status === 'CLAIMED');
  const open = dares.filter((d) => d.status === 'OPEN');

  return (
    <div className="min-h-screen bg-[#050508] lg:pl-[220px] pb-24">
      <div className="sticky top-0 z-10 bg-[#050508]/95 backdrop-blur-xl border-b border-white/6 flex items-center justify-between px-4 py-3">
        <button onClick={() => navigate(-1)} className="p-2 rounded-full bg-white/8 text-white/70 active:bg-white/15 transition" aria-label="Back">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-white font-semibold text-base">Dares</h1>
        <button
          onClick={() => setComposerOpen(true)}
          className="p-2 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white"
          aria-label="Create a dare"
        >
          <Plus className="w-5 h-5" />
        </button>
      </div>

      <div className="max-w-[600px] mx-auto px-4 py-6 space-y-6">
        {loading ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 text-[#ff4d8d] animate-spin" /></div>
        ) : loadError ? (
          <div className="flex flex-col items-center gap-3 py-20 text-center">
            <p className="text-white/50 text-sm">Couldn't load dares.</p>
            <button
              onClick={() => { setLoading(true); fetchFeed().finally(() => setLoading(false)); }}
              className="text-[#ff4d8d] text-sm font-semibold"
            >
              Try again
            </button>
          </div>
        ) : dares.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-20 text-center">
            <Flame className="w-10 h-10 text-white/20" />
            <p className="text-white/50 text-sm max-w-xs">No dares yet. Dares from people you follow show up here. Drop one for your followers.</p>
            <button
              onClick={() => setComposerOpen(true)}
              className="bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-semibold px-6 py-3 rounded-full"
            >
              Drop a dare
            </button>
          </div>
        ) : (
          <>
            {claimed.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-white/40 text-[11px] font-semibold uppercase tracking-widest px-1">Your dares</h2>
                {claimed.map((dare) => (
                  <DareCard key={dare.id} dare={dare}>
                    <button
                      onClick={() => postProof(dare)}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-xs font-bold"
                    >
                      <Video className="w-3.5 h-3.5" /> Post proof
                    </button>
                  </DareCard>
                ))}
              </section>
            )}
            {open.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-white/40 text-[11px] font-semibold uppercase tracking-widest px-1">Open dares</h2>
                {open.map((dare) => (
                  <DareCard key={dare.id} dare={dare}>
                    <button
                      onClick={() => claim(dare)}
                      disabled={!!claimingId}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/10 border border-white/15 text-white text-xs font-bold hover:bg-white/15 disabled:opacity-50 transition"
                    >
                      {claimingId === dare.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Flame className="w-3.5 h-3.5 text-[#ff4d8d]" />}
                      Send it
                    </button>
                  </DareCard>
                ))}
              </section>
            )}
          </>
        )}

        <div ref={loaderRef} style={{ height: '4px' }}>
          {loadingMore && (
            <div className="h-16 flex items-center justify-center">
              <Loader2 className="w-5 h-5 text-white/30 animate-spin" />
            </div>
          )}
        </div>
      </div>

      {composerOpen && <CreateDareModal onClose={() => setComposerOpen(false)} />}
    </div>
  );
}

function DareCard({ dare, children }: { dare: Dare; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-4 flex items-start gap-4">
      <div className="flex-1 min-w-0">
        <p className="text-white text-[15px] font-medium leading-snug break-words">{dare.text}</p>
        <p className="text-white/35 text-xs mt-2">
          Anonymous · {formatDistanceToNow(new Date(dare.createdAt), { addSuffix: true })}
        </p>
      </div>
      <div className="flex-none">{children}</div>
    </div>
  );
}
