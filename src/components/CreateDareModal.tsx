import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Flame, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { dareService, type Dare } from '../services/dares';
import { errorMessage } from '../utils/errors';
import Button from './ui/Button';

const MAX_LENGTH = 200;

interface Props {
  onClose: () => void;
  onCreated?: (dare: Dare) => void;
}

export default function CreateDareModal({ onClose, onCreated }: Props) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const trimmed = text.trim();

  const submit = async () => {
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const dare = await dareService.create(trimmed);
      toast.success('Dare sent to your followers');
      onCreated?.(dare);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not create dare. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        // z-[100]: above the persistent bottom Navigation bar (z-50), same as ReportModal.
        className="fixed inset-0 z-[100] bg-black/50 flex items-end sm:items-center justify-center p-4"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          initial={{ y: 60, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 60, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-[#ff4d8d]" />
              <h2 className="font-bold text-gray-900 text-lg">Drop a dare</h2>
            </div>
            <button onClick={onClose} className="p-1 rounded-full hover:bg-gray-100" aria-label="Close">
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>

          <textarea
            rows={3}
            autoFocus
            placeholder="Dare someone to…"
            maxLength={MAX_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-[#ff4d8d] resize-none text-sm text-gray-900"
          />
          <div className="flex items-center justify-between mt-2 mb-5">
            <p className="flex items-center gap-1.5 text-xs text-gray-500">
              <EyeOff className="w-3.5 h-3.5" />
              Anonymous. Only your followers see it.
            </p>
            <span className="text-xs text-gray-400">{text.length}/{MAX_LENGTH}</span>
          </div>

          <div className="flex gap-3">
            <Button variant="ghost" className="flex-1 !text-gray-600 hover:!bg-gray-100" onClick={onClose}>Cancel</Button>
            <Button variant="primary" className="flex-1" disabled={!trimmed} isLoading={submitting} onClick={submit}>
              Send dare
            </Button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
