import { Bot, Check, Repeat, RotateCcw, X } from 'lucide-react';
import { useStudioStore, useReviewTx } from '../../store/studioStore';
import { touchedRange } from '../../lib/diff';
import { barRangeLabel } from '../../lib/format';
import { Button, cx, IconButton, Kbd } from '../kit/Button';

/** Floating review controls over the arrangement while a change is in focus. */
export function ReviewBar() {
  const tx = useReviewTx();
  const session = useStudioStore((s) => s.session);
  const mode = useStudioStore((s) => s.auditionMode);
  const audition = useStudioStore((s) => s.auditionTransaction);
  const setMode = useStudioStore((s) => s.setAuditionMode);
  const loop = useStudioStore((s) => s.loopTransaction);
  const accept = useStudioStore((s) => s.acceptTransaction);
  const revert = useStudioStore((s) => s.requestRevert);
  const focus = useStudioStore((s) => s.focusReview);
  if (!tx || !session) return null;
  const pending = tx.status === 'pending_review';
  const range = touchedRange(tx, session);
  const canRevert = tx.status !== 'reverted';
  const isLatest = tx.revisionAfter === session.revision;

  const ab = (m: 'before' | 'after', label: string, has: boolean) => (
    <button
      onClick={() => (mode === m ? void setMode('live') : void audition(tx.id, m))}
      disabled={!has}
      title={has ? `${m === 'before' ? 'Before' : 'After'} this change (${label})` : 'No render for single edits'}
      className={cx(
        'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors disabled:opacity-35',
        mode === m ? 'bg-agent text-on-brand' : 'text-fg/85 hover:bg-fg/[0.08]'
      )}
    >
      {label}
      <span className="font-normal opacity-70">{m === 'before' ? 'Before' : 'After'}</span>
    </button>
  );

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-full animate-slide-up items-center gap-1 rounded-xl border border-agent/40 bg-raised/95 p-1 pl-3 shadow-[0_0_0_1px_rgb(var(--agent)/0.15),0_16px_40px_-12px_rgb(0_0_0/0.7)] backdrop-blur">
        <Bot size={14} className="shrink-0 text-agent" />
        <div className="mr-1 min-w-0 max-w-[260px] pl-1">
          <div className="truncate text-xs font-semibold leading-4">{tx.title}</div>
          <div className="truncate text-2xs leading-3 text-faint">
            {pending ? 'Reviewing' : tx.status === 'reverted' ? 'Reverted' : 'Kept'}
            {range ? ` · ${barRangeLabel(range.start, range.end, session.timeSigNumerator)}` : ''}
            {tx.audition?.scope === 'passage'
              ? ` · A/B ${barRangeLabel(tx.audition.startBeat, tx.audition.endBeat, session.timeSigNumerator)}`
              : tx.audition?.scope === 'song'
                ? ' · A/B whole song'
                : ''}
          </div>
        </div>
        <div className="flex items-center rounded-lg bg-sunken p-0.5">
          {ab('before', 'A', tx.hasBeforeAudio)}
          {ab('after', 'B', tx.hasAfterAudio)}
        </div>
        {range && (
          <IconButton label="Loop changed passage" onClick={() => void loop(tx.id)}>
            <Repeat size={14} />
          </IconButton>
        )}
        {pending && (
          <>
            <div className="mx-0.5 h-5 w-px bg-line" />
            <Button variant="accent" size="sm" icon={<Check size={13} />} onClick={() => void accept(tx.id)}>
              Keep
            </Button>
            <Button
              variant="danger"
              size="sm"
              icon={<RotateCcw size={13} />}
              disabled={!canRevert}
              title={!canRevert ? 'Already reverted' : isLatest ? 'Restore the session to before this change' : 'Undo just this change and keep later edits (shows a preview first)'}
              onClick={() => void revert(tx.id)}
            >
              Revert
            </Button>
          </>
        )}
        <div className="mx-0.5 hidden items-center gap-1 text-2xs text-faint 2xl:flex">
          <Kbd>A</Kbd>
          <Kbd>B</Kbd>
        </div>
        <IconButton label="Close review (Esc)" size="sm" onClick={() => focus(null)}>
          <X size={14} />
        </IconButton>
      </div>
    </div>
  );
}
