import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Loader2, Heart, UserPlus, MessageCircle, DoorOpen, Gavel, Trophy, CalendarCheck, Info } from 'lucide-react';
import { motion } from 'framer-motion';
import { normalizeAssetUrl } from '../utils/helpers';
import { getSocket } from '../lib/socket';
import { useAuth } from '../contexts/auth';
import { socialService } from '../services/social';
import DateConfirmationPrompt from '../components/DateConfirmationPrompt';
import type { SocialNotification } from '../types';

type NotificationMeta = {
  icon: typeof Heart; color: string; label: string;
  /** Full sentence with no actor name in front (system notices). */
  standalone?: boolean;
};

const TYPE_META: Record<SocialNotification['type'], NotificationMeta> = {
  NEW_FOLLOWER:   { icon: UserPlus,       color: '#8b5cf6', label: 'started following you' },
  POST_LIKED:     { icon: Heart,          color: '#ff4d8d', label: 'liked your post' },
  POST_COMMENTED: { icon: MessageCircle,  color: '#06b6d4', label: 'commented on your post' },
  NEW_MATCH:      { icon: Heart,          color: '#f59e0b', label: 'matched with you 💕' },
};

// Types the backend sends that the shared SocialNotification union doesn't
// list (kept additive-only). Unknown future types use FALLBACK_META rather
// than crashing the whole list.
const AUCTION_TYPES = new Set(['AUCTION_ENTRANCE_REQUEST', 'AUCTION_ENTRANCE_ACCEPTED', 'AUCTION_WON', 'AUCTION_BID_NOT_SELECTED', 'ACCOUNTABILITY_RESTRICTED']);
const EXTRA_TYPE_META: Record<string, NotificationMeta> = {
  AUCTION_ENTRANCE_REQUEST:  { icon: DoorOpen, color: '#8b5cf6', label: 'asked to join your date auction' },
  AUCTION_ENTRANCE_ACCEPTED: { icon: Gavel,    color: '#ff4d8d', label: 'let you into their date auction — pitch your date' },
  AUCTION_WON:               { icon: Trophy,   color: '#f59e0b', label: "picked your date plan — it's a match 💕" },
  AUCTION_BID_NOT_SELECTED:  { icon: Gavel,    color: '#6b7280', label: "wrapped up their auction. Your plan wasn't picked this time" },
  DATE_CONFIRMATION_PROMPT:  { icon: CalendarCheck, color: '#10b981', label: '— quick check-in about your date' },
  ACCOUNTABILITY_RESTRICTED: { icon: Info, color: '#d97706', label: 'Your date auction access changed after a missed date. Tap to see what that means.', standalone: true },
};
const FALLBACK_META: NotificationMeta = { icon: Bell, color: '#6b7280', label: 'sent you an update' };

export default function Notifications() {
  const navigate = useNavigate();
  useAuth();
  const [notifications, setNotifications] = useState<SocialNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const socketRef = useRef<Awaited<ReturnType<typeof getSocket>> | null>(null);

  useEffect(() => {
    socialService.getNotifications()
      .then(setNotifications)
      .catch(() => {})
      .finally(() => setLoading(false));

    // Mark all read
    socialService.markAllNotificationsRead().catch(() => {});

    // Real-time
    let mounted = true;
    getSocket().then((socket) => {
      if (!mounted) return;
      socketRef.current = socket;
      socket.on('notification:new', (notif: SocialNotification) => {
        setNotifications((prev) => [notif, ...prev]);
      });
    });
    return () => {
      mounted = false;
      socketRef.current?.off('notification:new');
    };
  }, []);

  function handleTap(n: SocialNotification) {
    if (n.matchId) navigate('/matches');
    else if (AUCTION_TYPES.has(n.type)) navigate('/auctions');
    else if (n.postId) navigate(`/post/${n.postId}`);
    else if (n.actor?.id) navigate(`/profile/${n.actor.id}`);
  }

  return (
    <div className="min-h-screen bg-[#050508] pb-20 lg:pl-[220px]">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-[#050508]/90 backdrop-blur-md border-b border-white/5 px-4 py-4 flex items-center justify-between">
        <h1 className="text-white font-bold text-xl">Notifications</h1>
        {notifications.some((n) => !n.isRead) && (
          <button
            onClick={() => {
              socialService.markAllNotificationsRead().catch(() => {});
              setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
            }}
            className="text-xs text-[#ff4d8d] font-semibold"
          >
            Mark all read
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-24">
          <Loader2 className="w-7 h-7 text-[#ff4d8d] animate-spin" />
        </div>
      ) : notifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 gap-3">
          <Bell className="w-12 h-12 text-white/15" />
          <p className="text-white/40 text-sm">No notifications yet</p>
        </div>
      ) : (
        <div>
          {notifications.map((n, i) => {
            const meta   = TYPE_META[n.type] ?? EXTRA_TYPE_META[n.type as string] ?? FALLBACK_META;
            const Icon   = meta.icon;
            const avatar = normalizeAssetUrl(n.actor?.profilePictures?.[0]);

            const isPrompt = (n.type as string) === 'DATE_CONFIRMATION_PROMPT' && !!n.matchId;

            return (
              <motion.div
                key={n.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03 }}
                className={`border-b border-white/5 ${!n.isRead ? 'bg-white/4' : ''}`}
              >
              <button
                onClick={() => handleTap(n)}
                className="w-full flex items-center gap-3 px-4 py-4 hover:bg-white/3 transition"
              >
                {/* Avatar */}
                <div className="relative flex-none">
                  <div className="w-11 h-11 rounded-full bg-white/10 overflow-hidden">
                    {avatar && <img src={avatar} alt="" className="w-full h-full object-cover" />}
                  </div>
                  <div
                    className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: meta.color }}
                  >
                    <Icon className="w-2.5 h-2.5 text-white" />
                  </div>
                </div>

                {/* Text */}
                <div className="flex-1 text-left min-w-0">
                  <p className="text-white text-sm leading-snug">
                    {meta.standalone ? meta.label : (
                      <>
                        <span className="font-semibold">{n.actor?.firstName ?? 'Someone'}</span>
                        {' '}{meta.label}
                      </>
                    )}
                  </p>
                  <p className="text-white/30 text-xs mt-0.5">
                    {new Date(n.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </p>
                </div>

                {!n.isRead && (
                  <div className="w-2 h-2 rounded-full bg-[#ff4d8d] flex-none" />
                )}
              </button>
              {/* Answered right here, not behind a link. */}
              {isPrompt && (
                <div className="px-4 pb-4 pl-[4.25rem]">
                  <DateConfirmationPrompt matchId={n.matchId!} otherName={n.actor?.firstName} />
                </div>
              )}
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
