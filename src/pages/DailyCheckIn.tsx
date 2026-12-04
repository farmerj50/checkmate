import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { checkInService, type MoodCheckIn, type MoodValue } from '../services/checkins';
import { errorField, errorMessage } from '../utils/errors';

const MOODS: { value: MoodValue; label: string; emoji: string; tint: string }[] = [
  { value: 'GREAT', label: 'Great', emoji: '😎', tint: 'from-[#ff4d8d]/25 to-[#ffb86b]/10' },
  { value: 'MEH', label: 'Meh', emoji: '😐', tint: 'from-[#8b5cf6]/25 to-[#4338ca]/10' },
  { value: 'ROUGH', label: 'Rough', emoji: '🥲', tint: 'from-[#38bdf8]/25 to-[#4338ca]/10' },
  { value: 'WILD', label: 'Wild', emoji: '🤪', tint: 'from-[#f59e0b]/25 to-[#ff4d8d]/10' },
];

function moodMeta(mood: MoodValue) {
  return MOODS.find((m) => m.value === mood) ?? MOODS[0];
}

export default function DailyCheckIn() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [checkIn, setCheckIn] = useState<MoodCheckIn | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState<MoodValue | null>(null);

  async function loadToday() {
    setLoading(true);
    setLoadError(false);
    try {
      const today = await checkInService.getToday();
      setCheckIn(today.checkedIn ? today.checkIn : null);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadToday(); }, []);

  async function submit(mood: MoodValue) {
    if (submitting) return;
    setSubmitting(mood);
    try {
      const { checkIn: created } = await checkInService.submit(mood);
      setCheckIn(created);
      setJustSubmitted(true);
    } catch (err) {
      if (errorField(err, 'status') === 409) {
        toast('You already checked in today');
        await loadToday();
      } else {
        toast.error(errorMessage(err, 'Could not check in. Try again.'));
      }
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#050508] lg:pl-[220px]">
      <div className="sticky top-0 z-10 bg-[#050508]/95 backdrop-blur-xl border-b border-white/6 flex items-center justify-between px-4 py-3">
        <button onClick={() => navigate(-1)} className="p-2 rounded-full bg-white/8 text-white/70 active:bg-white/15 transition" aria-label="Back">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-white font-semibold text-base">Daily Check-In</h1>
        <div className="w-9" />
      </div>

      <div className="max-w-[520px] mx-auto px-4 py-8 sm:py-12">
        {loading ? (
          <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 text-[#ff4d8d] animate-spin" /></div>
        ) : loadError ? (
          <div className="flex flex-col items-center gap-3 py-20 text-center">
            <p className="text-white/50 text-sm">Couldn't load today's check-in.</p>
            <button onClick={loadToday} className="text-[#ff4d8d] text-sm font-semibold">Try again</button>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {checkIn ? (
              <motion.div key="result" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
                <ResultCard checkIn={checkIn} reveal={justSubmitted} />
                {checkIn.postId && (
                  <motion.div
                    initial={justSubmitted ? { opacity: 0 } : false}
                    animate={{ opacity: 1 }}
                    transition={{ delay: justSubmitted ? 1.2 : 0 }}
                    className="space-y-3"
                  >
                    <div className="flex items-center justify-center gap-2 text-white/60 text-sm">
                      <Check className="w-4 h-4 text-emerald-400" />
                      {justSubmitted ? 'Shared to your feed' : 'Already shared to your feed today'}
                    </div>
                    <div className="flex gap-3">
                      <button
                        onClick={() => navigate(`/post/${checkIn.postId}`)}
                        className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-[#ff4d8d] to-[#8b5cf6] text-white text-sm font-bold"
                      >
                        View post
                      </button>
                      <button onClick={() => navigate('/home')} className="flex-1 py-3 rounded-2xl bg-white/8 border border-white/10 text-white/80 text-sm font-semibold">
                        Back to feed
                      </button>
                    </div>
                  </motion.div>
                )}
                {!justSubmitted && <p className="text-center text-white/35 text-xs">Come back tomorrow for a fresh one.</p>}
              </motion.div>
            ) : (
              <motion.div key="picker" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="space-y-6">
                <div className="text-center">
                  <h2 className="text-white text-2xl font-bold">How's your day going?</h2>
                  <p className="text-white/45 text-sm mt-2">Pick one. You'll get a roast or a pep talk, and it gets posted to your feed.</p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {MOODS.map((m) => (
                    <button
                      key={m.value}
                      onClick={() => submit(m.value)}
                      disabled={!!submitting}
                      className={`relative flex flex-col items-center justify-center gap-2 py-8 rounded-3xl border border-white/10 bg-gradient-to-br ${m.tint} hover:border-white/25 active:scale-[0.97] disabled:opacity-60 transition-all`}
                    >
                      {submitting === m.value
                        ? <Loader2 className="w-8 h-8 text-white animate-spin" />
                        : <span className="text-4xl" aria-hidden>{m.emoji}</span>}
                      <span className="text-white font-semibold">{m.label}</span>
                    </button>
                  ))}
                </div>
                {submitting && <p className="text-center text-white/40 text-xs">Cooking up something…</p>}
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}

function ResultCard({ checkIn, reveal }: { checkIn: MoodCheckIn; reveal: boolean }) {
  const meta = moodMeta(checkIn.mood);
  const words = checkIn.generatedText.split(' ');
  return (
    <motion.div
      initial={reveal ? { scale: 0.92, opacity: 0 } : false}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 220, damping: 20 }}
      className={`rounded-3xl border border-white/10 bg-gradient-to-br ${meta.tint} p-7 text-center`}
    >
      <div className="text-5xl mb-3" aria-hidden>{meta.emoji}</div>
      <p className="text-white/40 text-[10px] font-semibold uppercase tracking-widest mb-4">Today: {meta.label}</p>
      <p className="text-white text-lg font-semibold leading-snug">
        {reveal
          ? words.map((w, i) => (
              <motion.span key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 + i * 0.04 }}>
                {w}{' '}
              </motion.span>
            ))
          : checkIn.generatedText}
      </p>
    </motion.div>
  );
}
