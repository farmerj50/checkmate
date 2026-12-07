import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { spaceApi } from './api';

export function SpaceEntry() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    spaceApi
      .capabilities()
      .then((result) => {
        if (active) setAvailable(result.enabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!available) return null;
  return (
    <Link
      to="/profile/space"
      className="flex items-center justify-between gap-4 rounded-3xl border border-violet-300/30 bg-violet-400/10 p-5 text-white"
    >
      <div>
        <p className="font-semibold">Your Space</p>
        <p className="mt-1 text-sm text-slate-300">
          Themes, photos, and a little personality. Make your profile yours.
        </p>
      </div>
      <Sparkles className="shrink-0 text-violet-300" />
    </Link>
  );
}
