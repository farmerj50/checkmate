import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { auctionService, type DateConfirmationView } from '../services/auctions';
import { auctionErrorMessage } from '../services/auctions/presentation';

interface Props {
  matchId: string;
  /** The other person's first name, for the question. */
  otherName?: string;
}

/**
 * "Did your date happen?" Yes/No for a won auction's match. One answer only:
 * after answering it settles into a quiet "thanks, recorded" state. Never shows
 * how the other person answered.
 */
export default function DateConfirmationPrompt({ matchId, otherName }: Props) {
  const [confirmation, setConfirmation] = useState<DateConfirmationView | null | undefined>(undefined);
  const [sending, setSending] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    auctionService.getDateConfirmation(matchId)
      .then((c) => { if (!cancelled) setConfirmation(c); })
      .catch(() => { if (!cancelled) setConfirmation(null); });
    return () => { cancelled = true; };
  }, [matchId]);

  async function answer(didItHappen: boolean) {
    if (!confirmation || sending !== null) return;
    setSending(didItHappen);
    try {
      setConfirmation(await auctionService.respondToDateConfirmation(confirmation.id, didItHappen));
    } catch (err) {
      toast.error(auctionErrorMessage(err, "Couldn't record your answer"));
      setConfirmation(await auctionService.getDateConfirmation(matchId).catch(() => confirmation));
    } finally {
      setSending(null);
    }
  }

  if (confirmation === undefined) {
    return <div className="h-10 flex items-center"><Loader2 className="w-4 h-4 text-white/30 animate-spin" /></div>;
  }
  if (confirmation === null) return null;

  if (confirmation.respondedByMe) {
    return (
      <p className="flex items-center gap-1.5 text-white/50 text-xs">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Thanks — your answer is recorded.
      </p>
    );
  }
  if (confirmation.status !== 'PENDING') {
    return <p className="text-white/40 text-xs">This check-in has closed.</p>;
  }

  const deadline = new Date(confirmation.windowClosesAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3">
      <p className="text-white text-sm font-semibold">Did your date{otherName ? ` with ${otherName}` : ''} happen?</p>
      <p className="text-white/40 text-xs mt-0.5">Only you see your answer. Answer by {deadline}.</p>
      <div className="flex gap-2 mt-3">
        <button
          onClick={() => answer(true)}
          disabled={sending !== null}
          className="flex-1 py-2 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {sending === true && <Loader2 className="w-4 h-4 animate-spin" />} Yes, we met
        </button>
        <button
          onClick={() => answer(false)}
          disabled={sending !== null}
          className="flex-1 py-2 rounded-full bg-white/8 border border-white/10 text-white/80 text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {sending === false && <Loader2 className="w-4 h-4 animate-spin" />} No, it didn't happen
        </button>
      </div>
    </div>
  );
}
