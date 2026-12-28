import { Lock } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';

/** Shown over the arrangement while the agent's transaction holds the session. */
export function LockBanner() {
  const lock = useStudioStore((s) => s.engineStatus?.lock ?? null);
  if (!lock) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[54px] z-30 flex justify-center px-4">
      <div className="flex max-w-[640px] animate-slide-up items-center gap-2.5 rounded-lg border border-agent/40 bg-raised/95 px-3 py-2 text-xs backdrop-blur">
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-agent opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-agent" />
        </span>
        <span className="min-w-0 truncate">
          <span className="font-medium text-fg">Agent is working on “{lock.title}”</span>
          <span className="text-subtle"> · editing paused, play, loop and marks still work</span>
        </span>
        <Lock size={12} className="shrink-0 text-subtle" />
      </div>
    </div>
  );
}
