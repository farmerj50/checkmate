import { useCallback, useEffect, useState } from 'react';
import { Info, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { auctionService, type AccountabilityDetails, type AccountabilityTier } from '../services/auctions';
import { auctionErrorMessage } from '../services/auctions/presentation';

interface Props {
  /** Which action the notice sits next to; changes the wording, not the data. */
  context: 'host' | 'bid';
  /** Called after a successful dispute so the parent can re-check what's allowed. */
  onChanged?: () => void;
}

const WHAT_CHANGED: Record<Exclude<AccountabilityTier, 'NONE'>, { host: string; bid: string }> = {
  REDUCED_CAPACITY: {
    host: 'After a recent missed date, there\'s a 14-day wait between auctions you host.',
    bid: 'After a recent missed date, you can have one bid in at a time.',
  },
  HOSTING_BLOCKED: {
    host: "After a few recent missed dates, hosting is paused for now. You can still have one bid in at a time.",
    bid: 'After a few recent missed dates, you can have one bid in at a time.',
  },
  ESCALATED: {
    host: 'Date auctions are paused on your account while recent missed dates are reviewed.',
    bid: 'Date auctions are paused on your account while recent missed dates are reviewed.',
  },
};

const fmt = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Shown wherever your own accountability tier limits what you can do. Explains
 * what's limited, that it lifts on its own, and lets you dispute a record you
 * think is wrong. Renders nothing for accounts in good standing.
 */
export default function AccountabilityNotice({ context, onChanged }: Props) {
  const [status, setStatus] = useState<AccountabilityDetails | null>(null);
  const [disputing, setDisputing] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(() => {
    auctionService.getAccountability().then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(load, [load]);

  async function dispute(recordId: string) {
    setDisputing(recordId);
    try {
      await auctionService.disputeNoShow(recordId);
      toast.success('Dispute submitted. It continues to count unless a reviewer approves it.');
      load();
      onChanged?.();
    } catch (err) {
      toast.error(auctionErrorMessage(err, "Couldn't dispute that record"));
    } finally {
      setDisputing(null);
      setConfirmId(null);
    }
  }

  if (!status || status.tier === 'NONE') return null;
  const records = status.records.filter((r) => r.disputeStatus !== 'APPROVED');

  return (
    <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-4">
      <div className="flex items-start gap-2.5">
        <Info className="w-4 h-4 text-amber-200 flex-none mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-white text-sm">{WHAT_CHANGED[status.tier][context]}</p>
          <p className="text-white/50 text-xs mt-1">
            This comes from {status.activeRecordCount} recent {status.activeRecordCount === 1 ? 'date' : 'dates'} marked as
            not having happened. Each one stops counting {status.decayDays} days after it was recorded
            {status.earliestExpiresAt ? ` — the next on ${fmt(status.earliestExpiresAt)}` : ''}.
          </p>

          {records.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {records.map((r) => (
                <li key={r.id} className="flex items-center gap-2 text-xs">
                  <span className="text-white/60 flex-1 min-w-0 truncate">
                    Date with {r.dateWith.firstName} · {fmt(r.createdAt)}
                  </span>
                  {r.disputeStatus === 'PENDING' ? (
                    <span className="text-amber-200/80">Review pending · still counts</span>
                  ) : r.disputeStatus === 'REJECTED' ? (
                    <span className="text-rose-300/80">Review completed · record upheld</span>
                  ) : disputing === r.id ? (
                    <Loader2 className="w-3.5 h-3.5 text-white/40 animate-spin" />
                  ) : confirmId === r.id ? (
                    <>
                      <button onClick={() => dispute(r.id)} className="text-amber-200 font-semibold">Yes, dispute</button>
                      <button onClick={() => setConfirmId(null)} className="text-white/40">Cancel</button>
                    </>
                  ) : (
                    <button onClick={() => setConfirmId(r.id)} className="text-white/50 underline underline-offset-2 hover:text-white">
                      This is wrong
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
