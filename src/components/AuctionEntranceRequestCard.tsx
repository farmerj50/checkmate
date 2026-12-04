import { Link } from 'react-router-dom';
import { Check, Loader2, X } from 'lucide-react';
import { normalizeAssetUrl } from '../utils/helpers';
import type { AuctionEntranceRequestItem } from '../types';

interface Props {
  request: AuctionEntranceRequestItem;
  /** All guest spots are taken: accepting is disabled until one frees up. */
  seatsFull: boolean;
  busy?: boolean;
  onAccept: () => void;
  onDeny: () => void;
}

/**
 * Someone outside the host's usual filters asking to bid. Profile summary +
 * accept/deny. Accepted requests stay listed (as "Let in") until that person
 * places their bid, because they're holding one of the 3 guest spots.
 */
export default function AuctionEntranceRequestCard({ request, seatsFull, busy, onAccept, onDeny }: Props) {
  const { requester } = request;
  const avatar = normalizeAssetUrl(requester.profilePictures?.[0]);
  const details = [requester.age, requester.location].filter(Boolean).join(' · ');
  const accepted = request.status === 'ACCEPTED';

  return (
    <div className="flex items-start gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/8">
      <Link to={`/profile/${requester.id}`} className="flex-none">
        <div className="w-11 h-11 rounded-full bg-white/10 overflow-hidden flex items-center justify-center text-white/60 font-semibold">
          {avatar ? <img src={avatar} alt="" className="w-full h-full object-cover" /> : requester.firstName.charAt(0)}
        </div>
      </Link>

      <div className="flex-1 min-w-0">
        <Link to={`/profile/${requester.id}`} className="text-white text-sm font-semibold hover:underline">
          {requester.firstName}
        </Link>
        {details && <p className="text-white/40 text-xs">{details}</p>}
        {requester.bio && <p className="text-white/60 text-xs mt-1 line-clamp-2">{requester.bio}</p>}
        {!accepted && seatsFull && (
          <p className="text-amber-300/80 text-[11px] mt-1.5">All 3 guest spots are taken. A spot frees up if you remove a guest's bid.</p>
        )}
      </div>

      {accepted ? (
        <span className="flex-none px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 text-[11px] font-semibold">
          Let in · awaiting bid
        </span>
      ) : (
        <div className="flex-none flex items-center gap-1.5">
          {busy ? (
            <Loader2 className="w-4 h-4 text-white/50 animate-spin mx-3" />
          ) : (
            <>
              <button
                onClick={onDeny}
                aria-label={`Deny ${requester.firstName}`}
                className="w-8 h-8 rounded-full bg-white/8 text-white/60 hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
              <button
                onClick={onAccept}
                disabled={seatsFull}
                aria-label={`Let ${requester.firstName} in`}
                className="h-8 px-3 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                <Check className="w-3.5 h-3.5" /> Let in
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
