import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  Clipboard,
  ClipboardCheck,
  Code2,
  Crosshair,
  History,
  Inbox,
  Repeat,
  RotateCcw,
  Terminal,
  User,
} from 'lucide-react';
import { useStudioStore, usePendingReviews } from '../../store/studioStore';
import { useSettings } from '../../store/settingsStore';
import { TransactionRecord } from '../../types';
import { diffStats, findClip, touchedRange } from '../../lib/diff';
import { agentBriefing, cli, clipReference, copyText, notesReference, rangeReference } from '../../lib/agentRef';
import { barRangeLabel, timeAgo } from '../../lib/format';
import { Button, cx, IconButton } from '../kit/Button';
import { Segmented } from '../kit/Controls';
import { DiffList } from './DiffList';
import { CueList } from './Cues';
import { MapPin } from 'lucide-react';

function useNow(interval = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(t);
  }, [interval]);
  return now;
}

/** The musician's current focus, phrased for the agent. */
export function useFocusReference(): string | undefined {
  const session = useStudioStore((s) => s.session);
  const clipId = useStudioStore((s) => s.selectedClipId);
  const noteIds = useStudioStore((s) => s.selectedNoteIds);
  return useMemo(() => {
    if (!session) return undefined;
    const bpb = session.timeSigNumerator || 4;
    const parts: string[] = [];
    const clip = findClip(session, clipId);
    if (clip) {
      const track = session.tracks.find((t) => t.id === clip.trackId);
      const notes = (clip.notes ?? []).filter((n) => noteIds.includes(n.id));
      parts.push(notes.length ? notesReference(clip, notes, bpb) : clipReference(clip, track, bpb));
    }
    if (session.loopEnabled) parts.push(`loop ${rangeReference(session.loopStartBeat, session.loopEndBeat, bpb)}`);
    return parts.length ? parts.join('; ') : undefined;
  }, [session, clipId, noteIds]);
}

export function AgentRail() {
  const tab = useStudioStore((s) => s.railTab);
  const setTab = useStudioStore((s) => s.setRailTab);
  const pending = usePendingReviews();
  const history = useStudioStore((s) => s.history);
  const cues = useStudioStore((s) => s.cues);
  const railWidth = useSettings((s) => s.railWidth);
  const setSetting = useSettings((s) => s.set);

  return (
    <aside className="relative flex h-full shrink-0 flex-col border-l border-line bg-surface" style={{ width: railWidth }}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        title="Drag to resize · double-click to reset"
        className="absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize transition-colors hover:bg-ring/40 active:bg-ring/60"
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const startX = e.clientX;
          const startW = railWidth;
          const move = (ev: PointerEvent) =>
            setSetting('railWidth', Math.round(Math.min(Math.max(260, startW + startX - ev.clientX), Math.min(720, window.innerWidth * 0.6))));
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
        onDoubleClick={() => setSetting('railWidth', 340)}
      />
      <PresenceHeader />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
        <RailTab
          active={tab === 'cues'}
          onClick={() => setTab('cues')}
          icon={<MapPin size={13} />}
          label="Cues"
          count={cues.filter((c) => c.status !== 'done').length}
          muted
        />
        <RailTab active={tab === 'review'} onClick={() => setTab('review')} icon={<Inbox size={13} />} label="Review" count={pending.length} />
        <RailTab active={tab === 'history'} onClick={() => setTab('history')} icon={<History size={13} />} label="History" count={history.length} muted />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === 'cues' ? <CueList /> : tab === 'review' ? <ReviewQueue /> : <HistoryList />}</div>
      <Handoff />
    </aside>
  );
}

function RailTab({
  active,
  onClick,
  icon,
  label,
  count,
  muted,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count: number;
  muted?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors',
        active ? 'bg-fg/[0.07] text-fg' : 'text-subtle hover:text-fg'
      )}
    >
      {icon}
      {label}
      {count > 0 && (
        <span
          className={cx(
            'lcd min-w-[18px] rounded-full px-1.5 text-center text-2xs leading-4',
            muted ? 'bg-fg/[0.08] text-subtle' : 'bg-brand text-on-brand'
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function PresenceHeader() {
  const agent = useStudioStore((s) => s.agent);
  const pending = usePendingReviews();
  const connection = useStudioStore((s) => s.connection);
  const now = useNow(1000);
  const editing = agent.status === 'editing';
  const lock = useStudioStore((s) => s.engineStatus?.lock ?? null);
  const ago = agent.lastActivity ? Math.max(0, Math.round((now - agent.lastActivity) / 1000)) : null;

  let title = 'Agent idle';
  let detail = 'Waiting for CLI or SDK activity on this session.';
  if (connection !== 'online') {
    title = 'Engine offline';
    detail = 'Reconnecting to the Tracktion engine…';
  } else if (lock) {
    title = 'Agent is editing';
    detail = `“${lock.title}” in progress. Editing is paused until it commits; you can still play, loop and mark spots.`;
  } else if (editing) {
    title = 'Agent is editing';
    detail = `${agent.edits} change${agent.edits === 1 ? '' : 's'} streaming in${ago !== null ? ` · ${ago}s ago` : ''}. A review card appears when it commits.`;
  } else if (pending.length) {
    title = `${pending.length} change${pending.length === 1 ? '' : 's'} to review`;
    detail = 'Audition A/B, then keep or revert.';
  } else if (agent.seen) {
    detail = 'All agent changes reviewed.';
  }

  return (
    <div className={cx('relative shrink-0 overflow-hidden border-b border-line px-4 py-3', editing && 'bg-agent/[0.06]')}>
      {editing && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] animate-shimmer"
          style={{
            backgroundImage: 'linear-gradient(90deg, transparent, rgb(var(--agent)), transparent)',
            backgroundSize: '200% 100%',
          }}
        />
      )}
      <div className="flex items-center gap-3">
        <div
          className={cx(
            'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
            editing ? 'border-agent/50 bg-agent/15 text-agent' : pending.length ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line bg-raised text-subtle'
          )}
        >
          <Terminal size={16} />
          <span
            className={cx(
              'absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface',
              connection !== 'online' ? 'bg-danger' : editing ? 'animate-ember bg-agent' : pending.length ? 'bg-brand' : 'bg-faint'
            )}
          />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold leading-5">{title}</div>
          <div className="text-xs leading-4 text-subtle">{detail}</div>
        </div>
      </div>
    </div>
  );
}

function ReviewQueue() {
  const pending = usePendingReviews();
  if (!pending.length) {
    return (
      <div className="p-3">
        <ConnectAgent />
      </div>
    );
  }
  return (
    <div className="space-y-2.5 p-3">
      {pending.map((tx) => (
        <ReviewCard key={tx.id} tx={tx} />
      ))}
    </div>
  );
}

function StatChip({ tone, children }: { tone: 'add' | 'del' | 'mod' | 'neutral'; children: React.ReactNode }) {
  const cls =
    tone === 'add'
      ? 'bg-add/12 text-add border-add/25'
      : tone === 'del'
        ? 'bg-del/12 text-del border-del/25'
        : tone === 'mod'
          ? 'bg-mod/12 text-mod border-mod/25'
          : 'bg-fg/[0.05] text-subtle border-line';
  return <span className={cx('lcd rounded-[4px] border px-1.5 py-px text-2xs', cls)}>{children}</span>;
}

export function DiffChips({ tx }: { tx: TransactionRecord }) {
  const st = diffStats(tx);
  const chips: React.ReactNode[] = [];
  const add = (key: string, tone: 'add' | 'del' | 'mod' | 'neutral', text: string) =>
    chips.push(
      <StatChip key={key} tone={tone}>
        {text}
      </StatChip>
    );
  if (st.tracks.added) add('ta', 'add', `+${st.tracks.added} track${st.tracks.added > 1 ? 's' : ''}`);
  if (st.tracks.removed) add('tr', 'del', `−${st.tracks.removed} track${st.tracks.removed > 1 ? 's' : ''}`);
  if (st.clips.added) add('ca', 'add', `+${st.clips.added} clip${st.clips.added > 1 ? 's' : ''}`);
  if (st.clips.removed) add('cr', 'del', `−${st.clips.removed} clip${st.clips.removed > 1 ? 's' : ''}`);
  if (st.notes.added) add('na', 'add', `+${st.notes.added} notes`);
  if (st.notes.removed) add('nr', 'del', `−${st.notes.removed} notes`);
  if (st.notes.modified) add('nm', 'mod', `~${st.notes.modified} notes`);
  if (!st.notes.added && !st.notes.removed && !st.notes.modified && st.clips.modified)
    add('cm', 'mod', `~${st.clips.modified} clip${st.clips.modified > 1 ? 's' : ''}`);
  if (st.tracks.modified) add('tm', 'mod', `~${st.tracks.modified} track${st.tracks.modified > 1 ? 's' : ''}`);
  if (st.plugins) add('pl', 'mod', `${st.plugins} device${st.plugins > 1 ? 's' : ''}`);
  if (st.markers) add('mk', 'neutral', `${st.markers} marker${st.markers > 1 ? 's' : ''}`);
  st.global.forEach((g, i) => add(`g${i}`, 'neutral', g));
  if (!chips.length) return null;
  return <div className="flex flex-wrap gap-1">{chips}</div>;
}

function ReviewCard({ tx }: { tx: TransactionRecord }) {
  const session = useStudioStore((s) => s.session);
  const reviewTxId = useStudioStore((s) => s.reviewTxId);
  const mode = useStudioStore((s) => s.auditionMode);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const focusReview = useStudioStore((s) => s.focusReview);
  const audition = useStudioStore((s) => s.auditionTransaction);
  const setMode = useStudioStore((s) => s.setAuditionMode);
  const loop = useStudioStore((s) => s.loopTransaction);
  const accept = useStudioStore((s) => s.acceptTransaction);
  const revert = useStudioStore((s) => s.requestRevert);
  const stop = useStudioStore((s) => s.stop);
  const cues = useStudioStore((s) => s.cues);
  const answers = useMemo(() => cues.filter((c) => c.transactionIds?.includes(tx.id)), [cues, tx.id]);
  const now = useNow();
  const [open, setOpen] = useState(false);
  const focused = reviewTxId === tx.id;
  const range = touchedRange(tx, session);
  const bpb = session?.timeSigNumerator ?? 4;
  const canRevert = tx.status !== 'reverted';
  const isLatest = session ? tx.revisionAfter === session.revision : false;
  const activeMode = focused ? mode : 'live';

  return (
    <div
      className={cx(
        'animate-slide-up rounded-xl border bg-raised transition-shadow',
        focused ? 'border-agent/50 shadow-[0_0_0_1px_rgb(var(--agent)/0.25),0_8px_28px_-12px_rgb(var(--agent)/0.45)]' : 'border-line hover:border-line-strong'
      )}
    >
      <button className="block w-full px-3 pb-2 pt-3 text-left" onClick={() => focusReview(focused ? null : tx.id)}>
        <div className="flex items-start gap-2">
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-agent/15 text-agent">
            <Bot size={12} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <div className="truncate text-[13px] font-semibold leading-5">{tx.title}</div>
              <div className="shrink-0 text-2xs text-faint">{timeAgo(tx.timestamp, now)}</div>
            </div>
            {answers.length > 0 && (
              <div className="mt-0.5 truncate text-2xs text-brand" title={answers.map((c) => c.text).join('\n')}>
                Answers cue: {answers.map((c) => `“${c.text}”`).join(', ')}
              </div>
            )}
            {tx.prompt && <div className="mt-0.5 line-clamp-3 text-xs italic leading-4 text-subtle">“{tx.prompt}”</div>}
            <div className="mt-1 text-xs leading-4 text-fg/70">{tx.summary}</div>
          </div>
        </div>
        <div className="mt-2 pl-7">
          <DiffChips tx={tx} />
        </div>
      </button>

      <div className="flex items-center gap-1.5 px-3 pb-2.5 pl-10">
        <Segmented<'live' | 'before' | 'after'>
          size="xs"
          value={activeMode}
          onChange={(m) => {
            if (m === 'live') {
              void setMode('live');
              return;
            }
            if (activeMode === m && isPlaying) stop();
            else void audition(tx.id, m);
          }}
          options={[
            { value: 'before', label: 'A', title: tx.hasBeforeAudio ? 'Play before this change' : 'No before render (single edit)' },
            { value: 'after', label: 'B', title: tx.hasAfterAudio ? 'Play after this change' : 'No after render (single edit)' },
            { value: 'live', label: 'Live', title: 'Play the live session' },
          ]}
        />
        {range && (
          <button
            onClick={() => void loop(tx.id)}
            className="flex h-6 items-center gap-1 rounded-md border border-line px-1.5 text-2xs text-subtle hover:border-line-strong hover:text-fg"
            title="Loop the passage this change touched"
          >
            <Repeat size={11} />
            {barRangeLabel(range.start, range.end, bpb)}
          </button>
        )}
        <div className="flex-1" />
        <IconButton label="Details" size="xs" active={open} onClick={() => setOpen((o) => !o)}>
          <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
        </IconButton>
      </div>

      {open && (
        <div className="border-t border-line px-3 py-2.5">
          <DiffList tx={tx} />
        </div>
      )}

      <div className="flex gap-1.5 border-t border-line p-2">
        <Button variant="accent" size="sm" className="flex-1" icon={<Check size={13} />} onClick={() => void accept(tx.id)}>
          Keep
        </Button>
        <Button
          variant="danger"
          size="sm"
          className="flex-1"
          icon={<RotateCcw size={13} />}
          disabled={!canRevert}
          onClick={() => void revert(tx.id)}
          title={!canRevert ? 'Already reverted' : isLatest ? 'Restore the session to before this change' : 'Undo just this change and keep later edits (shows a preview first)'}
        >
          Revert
        </Button>
      </div>
    </div>
  );
}

function HistoryList() {
  const history = useStudioStore((s) => s.history);
  const reviewTxId = useStudioStore((s) => s.reviewTxId);
  const focusReview = useStudioStore((s) => s.focusReview);
  const [filter, setFilter] = useState<'all' | 'agent' | 'musician'>('all');
  const now = useNow();
  const rows = history.filter((h) => filter === 'all' || h.actor === filter);
  return (
    <div className="p-2">
      <div className="flex items-center justify-between px-1 pb-2">
        <Segmented
          size="xs"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'agent', label: 'Agent' },
            { value: 'musician', label: 'You' },
          ]}
        />
        <span className="text-2xs text-faint">{rows.length} entries</span>
      </div>
      {rows.length === 0 && <div className="px-2 py-8 text-center text-sm text-faint">No edits yet.</div>}
      <ol className="relative">
        {rows.map((tx, i) => {
          const status =
            tx.status === 'pending_review' ? 'pending' : tx.status === 'reverted' ? 'reverted' : tx.actor === 'agent' ? 'kept' : '';
          return (
            <li key={tx.id} className="relative">
              {i < rows.length - 1 && <div className="absolute bottom-0 left-[17px] top-7 w-px bg-line" />}
              <button
                onClick={() => focusReview(reviewTxId === tx.id ? null : tx.id)}
                className={cx(
                  'flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
                  reviewTxId === tx.id ? 'bg-agent/[0.08]' : 'hover:bg-fg/[0.04]'
                )}
              >
                <div
                  className={cx(
                    'relative z-[1] mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                    tx.actor === 'agent' ? 'border-agent/40 bg-agent/15 text-agent' : 'border-line-strong bg-raised text-subtle'
                  )}
                >
                  {tx.actor === 'agent' ? <Bot size={11} /> : <User size={11} />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className={cx('min-w-0 flex-1 truncate text-sm', tx.status === 'reverted' ? 'text-faint line-through' : 'text-fg/90')}>
                      {tx.title}
                    </span>
                    <span className="shrink-0 text-2xs text-faint">{timeAgo(tx.timestamp, now)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-2xs text-faint">{tx.summary}</span>
                    {status && (
                      <span
                        className={cx(
                          'shrink-0 rounded px-1 text-[9px] font-semibold uppercase tracking-wide',
                          status === 'pending' ? 'bg-brand/15 text-brand' : status === 'reverted' ? 'bg-del/12 text-del' : 'bg-add/12 text-add'
                        )}
                      >
                        {status}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CopyRow({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="group flex items-center gap-1 rounded-md border border-line bg-sunken pl-2">
      <code className="min-w-0 flex-1 truncate py-1.5 font-mono text-2xs text-fg/85" title={text}>
        {text}
      </code>
      <IconButton
        label={label ?? 'Copy'}
        size="xs"
        onClick={async () => {
          if (await copyText(text)) {
            setDone(true);
            setTimeout(() => setDone(false), 1400);
          }
        }}
      >
        {done ? <ClipboardCheck size={12} className="text-success" /> : <Clipboard size={12} />}
      </IconButton>
    </div>
  );
}

function ConnectAgent() {
  const engineUrl = useSettings((s) => s.engineUrl);
  const prefix = useSettings((s) => s.cliPrefix);
  const agentSeen = useStudioStore((s) => s.agent.seen);
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-line bg-raised p-3.5">
        <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold">
          <Code2 size={14} className="text-brand" />
          {agentSeen ? 'Nothing waiting for review' : 'Bring your agent'}
        </div>
        <p className="text-xs leading-[18px] text-subtle">
          Your agent runs in a terminal (Claude Code, Codex, or your own scripts). It reads and edits this session through the Amartrack
          CLI and JavaScript SDK, so it can write code to make musical changes. Each change it makes lands here with A/B audio for you to
          keep or revert.
        </p>
        <div className="mt-3 space-y-1.5">
          <div className="label">Point it at this engine</div>
          <CopyRow text={`export AMARTRACK_ENGINE_URL=${engineUrl}`} />
          <div className="label pt-1">Inspect, then script</div>
          <CopyRow text={cli(prefix, 'inspect')} />
          <CopyRow text={cli(prefix, 'run', './idea.mjs')} />
        </div>
      </div>
      <div className="rounded-xl border border-dashed border-line p-3 text-xs leading-[18px] text-faint">
        Tip: select a clip, some notes, or loop a passage, then use <span className="text-subtle">Copy briefing</span> below. Your agent
        gets the session map, your focus, and how to work with you.
      </div>
    </div>
  );
}

function Handoff() {
  const session = useStudioStore((s) => s.session);
  const toast = useStudioStore((s) => s.toast);
  const engineUrl = useSettings((s) => s.engineUrl);
  const cliPrefix = useSettings((s) => s.cliPrefix);
  const focus = useFocusReference();
  const clipId = useStudioStore((s) => s.selectedClipId);
  if (!session) return null;
  const clip = session.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  const track = clip && session.tracks.find((t) => t.id === clip.trackId);
  const bits = [clip && `${clip.name}${track ? ` · ${track.name}` : ''}`, session.loopEnabled && `loop ${barRangeLabel(session.loopStartBeat, session.loopEndBeat, session.timeSigNumerator)}`].filter(Boolean);
  const focusLabel = bits.length ? `Focus: ${bits.join(' · ')}` : undefined;
  return (
    <div className="shrink-0 border-t border-line bg-bg/40 p-3">
      <div className="mb-2 flex items-center gap-1.5">
        <Crosshair size={12} className="text-faint" />
        <div className="min-w-0 flex-1 truncate text-2xs text-faint" title={focus}>
          {focusLabel ?? 'Select a clip or loop a passage to share your focus'}
        </div>
      </div>
      <div className="flex gap-1.5">
        <Button
          variant="accent"
          size="sm"
          className="flex-1"
          icon={<Clipboard size={13} />}
          onClick={async () => {
            if (await copyText(agentBriefing({ session, engineUrl, cliPrefix, focus })))
              toast('Agent briefing copied', 'success', { detail: 'Paste it into your agent’s terminal.' });
          }}
          title="Session map, your focus, and how to use the CLI — paste into your agent"
        >
          Copy briefing
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!focus}
          icon={<Crosshair size={13} />}
          onClick={async () => {
            if (focus && (await copyText(focus))) toast('Focus copied', 'success');
          }}
          title="Copy just the current selection reference"
        >
          Copy focus
        </Button>
      </div>
    </div>
  );
}
