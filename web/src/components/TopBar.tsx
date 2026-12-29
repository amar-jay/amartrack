import { useEffect, useRef, useState } from 'react';
import {
  Headphones,
  ChevronDown,
  Download,
  FilePlus2,
  FolderOpen,
  LayoutTemplate,
  Loader2,
  PanelRight,
  Play,
  Redo2,
  Repeat,
  Save,
  Settings,
  SkipBack,
  Square,
  Undo2,
  Upload, Package } from 'lucide-react';
import { useStudioStore, usePendingReviews } from '../store/studioStore';
import { useSettings } from '../store/settingsStore';
import { NOTE_NAMES, SCALES, scaleLabel } from '../types';
import { fileName, formatPosition, formatTime, keyName, timeAgo } from '../lib/format';
import { Button, cx, Divider, IconButton, Kbd } from './kit/Button';
import { DragNumber } from './kit/DragNumber';
import { Modal, Popover } from './kit/Overlay';
import { StereoMeter } from './kit/Controls';
import { RecordButton } from './agent/Cues';

export function EmberMark({ size = 28 }: { size?: number }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <Headphones size={Math.round(size * 0.58)} strokeWidth={2.2} />
    </div>
  );
}

const TEMPLATES = [
  { id: 'lofi_sketch', name: 'Late-night lo-fi', detail: '88 BPM · D minor · drums, keys, bass, vinyl' },
  { id: 'house_groove', name: 'Midnight house', detail: '124 BPM · A minor · four-on-the-floor sketch' },
  { id: 'empty', name: 'Blank session', detail: 'Start from nothing' },
];

function SessionMenu() {
  const session = useStudioStore((s) => s.session);
  const saved = useStudioStore((s) => s.savedSessions);
  const fetchSaved = useStudioStore((s) => s.fetchSavedSessions);
  const loadTemplate = useStudioStore((s) => s.loadTemplate);
  const loadSaved = useStudioStore((s) => s.loadSavedSession);
  const save = useStudioStore((s) => s.saveSession);
  const exportMix = useStudioStore((s) => s.exportMix);
  const exportBundle = useStudioStore((s) => s.exportBundle);
  const upload = useStudioStore((s) => s.uploadAudioFile);
  const setNewOpen = useStudioStore((s) => s.setNewSessionOpen);
  const [open, setOpen] = useState(false);
  const engineStatus = useStudioStore((s) => s.engineStatus);
  const [confirm, setConfirm] = useState<{ label: string; run: () => void } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) void fetchSaved();
  }, [open, fetchSaved]);

  const guarded = (label: string, run: () => void) => {
    setOpen(false);
    setConfirm({ label, run });
  };

  return (
    <>
      <button
        ref={anchor}
        onClick={() => setOpen((o) => !o)}
        title={session?.filePath || 'Unsaved session'}
        className={cx(
          'group flex h-9 min-w-0 max-w-[320px] items-center gap-2 rounded-lg border border-transparent px-2.5 transition-colors hover:border-border hover:bg-muted/50',
          open && 'border-border bg-muted/50'
        )}
      >
        <span className="truncate text-[14px] font-semibold tracking-tight">{session?.name ?? 'Connecting…'}</span>
        {session && (
          <span className="shrink-0 rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
            rev {session.revision}
          </span>
        )}
        {session && (engineStatus ? engineStatus.dirty : !session.filePath) && (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" title="Unsaved changes (autosaved by the engine)">
            <span className="h-1.5 w-1.5 rounded-full bg-warn" />
            unsaved
          </span>
        )}
        <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
      </button>
      <input
        ref={file}
        type="file"
        accept="audio/wav,audio/x-wav,.wav,.aif,.aiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f, undefined, 0);
          e.target.value = '';
        }}
      />
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} width={320}>
        <div className="flex flex-col">
          <MenuRow icon={<FilePlus2 size={14} />} label="New session…" onClick={() => { setOpen(false); setNewOpen(true); }} />
          <MenuRow icon={<Save size={14} />} label="Save" hint="Ctrl S" onClick={() => { setOpen(false); void save(); }} />
          <MenuRow icon={<Download size={14} />} label="Export mixdown (WAV)" onClick={() => { setOpen(false); exportMix(); }} />
          <MenuRow icon={<Package size={14} />} label="Export project (zip with all audio)" onClick={() => { setOpen(false); void exportBundle(); }} />
          <MenuRow icon={<Upload size={14} />} label="Import audio file…" onClick={() => { setOpen(false); file.current?.click(); }} />
          <div className="my-1 h-px bg-line" />
          <div className="label px-2 pb-1 pt-1.5">Templates</div>
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]"
              onClick={() => guarded(`Open the “${t.name}” template`, () => void loadTemplate(t.id))}
            >
              <LayoutTemplate size={14} className="mt-0.5 shrink-0 text-subtle" />
              <div className="min-w-0">
                <div className="text-sm text-fg/90">{t.name}</div>
                <div className="truncate text-2xs text-faint">{t.detail}</div>
              </div>
            </button>
          ))}
          <div className="my-1 h-px bg-line" />
          <div className="label flex items-center justify-between px-2 pb-1 pt-1.5">
            <span>Saved sessions</span>
            <span className="font-normal normal-case tracking-normal">{saved.length}</span>
          </div>
          <div className="max-h-56 overflow-y-auto">
            {saved.length === 0 && <div className="px-2 py-2 text-xs text-faint">Nothing saved yet. Ctrl S saves to the engine workspace.</div>}
            {saved.map((s) => (
              <button
                key={s.filePath}
                title={s.filePath}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]"
                onClick={() => guarded(`Open “${s.name}”`, () => void loadSaved(s.filePath))}
              >
                <FolderOpen size={14} className="shrink-0 text-subtle" />
                <div className="min-w-0 flex-1 truncate text-sm text-fg/90">{s.name}</div>
                <div className="shrink-0 text-2xs text-faint">{timeAgo(s.modifiedAt)}</div>
              </button>
            ))}
          </div>
        </div>
      </Popover>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Replace the open session?" width={400}>
        <div className="space-y-4 p-4 text-sm text-subtle">
          <p>
            {confirm?.label} replaces the session in the engine and clears its review and undo history. Your agent will
            see the new session too.
            {engineStatus?.dirty && ' If you open without saving, the engine keeps your unsaved work as a recovery copy.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                const c = confirm;
                setConfirm(null);
                await save();
                c?.run();
              }}
            >
              Save, then open
            </Button>
            <Button
              variant="accent"
              onClick={() => {
                const c = confirm;
                setConfirm(null);
                c?.run();
              }}
            >
              Open
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function MenuRow({ icon, label, hint, onClick }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void }) {
  return (
    <button className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-sm text-fg/90 hover:bg-fg/[0.06]" onClick={onClick}>
      <span className="text-subtle">{icon}</span>
      <span className="flex-1">{label}</span>
      {hint && <span className="font-mono text-2xs text-faint">{hint}</span>}
    </button>
  );
}

export function NewSessionModal() {
  const open = useStudioStore((s) => s.newSessionOpen);
  const setOpen = useStudioStore((s) => s.setNewSessionOpen);
  const create = useStudioStore((s) => s.newSession);
  const [name, setName] = useState('Untitled Session');
  const [tempo, setTempo] = useState(92);
  const [root, setRoot] = useState(2);
  const [scale, setScale] = useState('minor');
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="New session" width={420}>
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setOpen(false);
          void create(name.trim() || 'Untitled Session', tempo, root, scale);
        }}
      >
        <label className="block space-y-1.5">
          <span className="label">Name</span>
          <input autoFocus className="field w-full" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className="block space-y-1.5">
            <span className="label">Tempo</span>
            <input
              type="number"
              min={40}
              max={240}
              className="field w-full"
              value={tempo}
              onChange={(e) => setTempo(Number(e.target.value) || 92)}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="label">Root</span>
            <select className="field w-full" value={root} onChange={(e) => setRoot(Number(e.target.value))}>
              {NOTE_NAMES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="label">Scale</span>
            <select className="field w-full" value={scale} onChange={(e) => setScale(e.target.value)}>
              {Object.keys(SCALES).map((s) => (
                <option key={s} value={s}>
                  {scaleLabel(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs text-faint">Creating a session replaces the open one in the engine.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="accent" type="submit">
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PositionDisplay() {
  const beat = useStudioStore((s) => s.playheadBeat);
  const session = useStudioStore((s) => s.session);
  const rendering = useStudioStore((s) => s.isRendering);
  const bpb = session?.timeSigNumerator ?? 4;
  const p = formatPosition(beat, bpb);
  return (
    <div className="flex w-[118px] flex-col items-start justify-center px-3" title="Position (bar . beat . sixteenth)">
      <div className="lcd text-[17px] font-medium leading-5 text-fg">
        {p.bar}
        <span className="text-faint">.</span>
        {p.beat}
        <span className="text-faint">.</span>
        {p.sixteenth}
      </div>
      <div className="lcd flex items-center gap-1 text-2xs leading-3 text-faint">
        {rendering ? (
          <span className="flex items-center gap-1 text-brand">
            <Loader2 size={9} className="animate-spin" /> rendering
          </span>
        ) : (
          formatTime(beat, session?.tempo ?? 120)
        )}
      </div>
    </div>
  );
}

function MeterPicker() {
  const session = useStudioStore((s) => s.session);
  const setSig = useStudioStore((s) => s.setTimeSignature);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!session) return null;
  const opts: Array<[number, number]> = [
    [4, 4],
    [3, 4],
    [2, 4],
    [5, 4],
    [6, 8],
    [7, 8],
  ];
  return (
    <>
      <button
        ref={anchor}
        onClick={() => setOpen((o) => !o)}
        className="flex h-full flex-col items-center justify-center rounded-md px-2.5 hover:bg-fg/[0.05]"
        title="Time signature"
      >
        <div className="lcd text-[13px] leading-4 text-fg">
          {session.timeSigNumerator}/{session.timeSigDenominator}
        </div>
        <div className="text-2xs leading-3 text-faint">meter</div>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} width={164} align="center">
        <div className="grid grid-cols-3 gap-1 p-1">
          {opts.map(([n, d]) => (
            <button
              key={`${n}/${d}`}
              onClick={() => {
                setOpen(false);
                void setSig(n, d);
              }}
              className={cx(
                'lcd h-8 rounded-md text-sm',
                session.timeSigNumerator === n && session.timeSigDenominator === d
                  ? 'bg-brand/15 text-brand'
                  : 'text-fg/85 hover:bg-fg/[0.07]'
              )}
            >
              {n}/{d}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

function KeyPicker() {
  const session = useStudioStore((s) => s.session);
  const setKey = useStudioStore((s) => s.setKey);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!session) return null;
  return (
    <>
      <button
        ref={anchor}
        onClick={() => setOpen((o) => !o)}
        className="flex h-full flex-col items-center justify-center rounded-md px-2.5 hover:bg-fg/[0.05]"
        title="Key and scale"
      >
        <div className="text-[13px] font-medium capitalize leading-4 text-fg">{keyName(session.keyRoot, session.keyScale)}</div>
        <div className="text-2xs leading-3 text-faint">key</div>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} width={252} align="center">
        <div className="space-y-2 p-1.5">
          <div className="grid grid-cols-6 gap-1">
            {NOTE_NAMES.map((n, i) => (
              <button
                key={n}
                onClick={() => void setKey(i, session.keyScale)}
                className={cx(
                  'h-7 rounded-md text-sm font-medium',
                  session.keyRoot === i ? 'bg-brand text-on-brand' : n.length > 1 ? 'bg-sunken text-subtle hover:text-fg' : 'bg-overlay text-fg/90 hover:bg-fg/10'
                )}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {Object.keys(SCALES).map((s) => (
              <button
                key={s}
                onClick={() => {
                  setOpen(false);
                  void setKey(session.keyRoot, s);
                }}
                className={cx(
                  'h-7 rounded-md px-2 text-left text-sm capitalize',
                  session.keyScale === s ? 'bg-brand/15 text-brand' : 'text-fg/85 hover:bg-fg/[0.07]'
                )}
              >
                {scaleLabel(s)}
              </button>
            ))}
          </div>
        </div>
      </Popover>
    </>
  );
}

function Transport() {
  const session = useStudioStore((s) => s.session);
  const isPlaying = useStudioStore((s) => s.isPlaying);
  const rendering = useStudioStore((s) => s.isRendering);
  const toggle = useStudioStore((s) => s.togglePlay);
  const toStart = useStudioStore((s) => s.returnToStart);
  const toggleLoop = useStudioStore((s) => s.toggleLoop);
  const setTempo = useStudioStore((s) => s.setTempo);
  const mode = useStudioStore((s) => s.auditionMode);

  return (
    <div className="flex h-10 items-stretch overflow-hidden rounded-xl border border-line bg-surface shadow-panel">
      <div className="flex items-center gap-0.5 px-1.5">
        <IconButton label="Return to start (Home)" onClick={toStart}>
          <SkipBack size={15} />
        </IconButton>
        <button
          aria-label={isPlaying ? 'Stop (Space)' : 'Play (Space)'}
          title={isPlaying ? 'Stop (Space)' : 'Play (Space)'}
          onClick={() => void toggle()}
          className={cx(
            'relative flex h-8 w-10 items-center justify-center rounded-lg transition-all',
            isPlaying ? 'bg-brand text-on-brand shadow-glow' : 'bg-fg/[0.08] text-fg hover:bg-fg/[0.13]'
          )}
        >
          {rendering ? (
            <Loader2 size={15} className="animate-spin" />
          ) : isPlaying ? (
            <Square size={13} fill="currentColor" />
          ) : (
            <Play size={15} fill="currentColor" className="translate-x-[1px]" />
          )}
        </button>
        <IconButton label="Loop (L)" active={session?.loopEnabled} onClick={() => void toggleLoop()}>
          <Repeat size={15} />
        </IconButton>
      </div>
      <div className="w-px bg-line" />
      <div className="flex items-center bg-sunken/60">
        <PositionDisplay />
      </div>
      <div className="w-px bg-line" />
      <div className="flex items-center gap-0.5 px-1">
        <div className="flex h-full flex-col items-center justify-center px-2.5">
          {session && (
            <DragNumber
              label="Tempo (BPM)"
              value={session.tempo}
              min={40}
              max={240}
              step={0.5}
              pxPerStep={3}
              digits={1}
              onCommit={(v) => void setTempo(v)}
              className="text-[13px] leading-4 text-fg"
            />
          )}
          <div className="text-2xs leading-3 text-faint">bpm</div>
        </div>
        <MeterPicker />
        <KeyPicker />
      </div>
      {mode !== 'live' && (
        <>
          <div className="w-px bg-line" />
          <div className="flex items-center px-2.5">
            <span className="rounded-md bg-agent/15 px-1.5 py-0.5 font-mono text-2xs font-semibold text-agent" title="Auditioning a change">
              {mode === 'before' ? 'A · BEFORE' : 'B · AFTER'}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function AgentPill() {
  const agent = useStudioStore((s) => s.agent);
  const pending = usePendingReviews();
  const setRailTab = useStudioStore((s) => s.setRailTab);
  const focusReview = useStudioStore((s) => s.focusReview);
  const railOpen = useSettings((s) => s.railOpen);
  const setSetting = useSettings((s) => s.set);

  const open = () => {
    setRailTab('review');
    if (!railOpen) setSetting('railOpen', true);
    if (pending[0]) focusReview(pending[0].id);
  };

  if (agent.status === 'editing') {
    return (
      <button
        onClick={open}
        className="flex h-8 items-center gap-2 rounded-lg border border-agent/35 bg-agent/10 pl-2.5 pr-3 text-sm font-medium text-agent"
        title="Your agent is changing the session through the CLI"
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-agent opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-agent" />
        </span>
        Agent editing
        <span className="lcd rounded bg-agent/20 px-1 text-2xs">{agent.edits}</span>
      </button>
    );
  }
  if (pending.length) {
    return (
      <button
        onClick={open}
        className="flex h-8 items-center gap-2 rounded-lg border border-brand/40 bg-brand/10 pl-2.5 pr-3 text-sm font-medium text-brand shadow-[0_0_16px_-6px_rgb(var(--brand)/0.6)]"
        title="Agent changes waiting for your review"
      >
        <span className="h-2 w-2 rotate-45 rounded-[2px] bg-brand" />
        {pending.length} to review
      </button>
    );
  }
  return null;
}

function MasterMeter() {
  const playing = useStudioStore((s) => s.isPlaying);
  return (
    <div className={cx('hidden items-center transition-opacity lg:flex', playing ? 'opacity-100' : 'opacity-0')}>
      <StereoMeter length={48} />
    </div>
  );
}

export function TopBar() {
  const session = useStudioStore((s) => s.session);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const openSettings = useStudioStore((s) => s.openSettings);
  const railOpen = useSettings((s) => s.railOpen);
  const setSetting = useSettings((s) => s.set);

  return (
    <header className="relative z-30 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-line bg-bg px-4">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex items-center gap-2.5 pr-2" title="Amartrack Studio">
          <EmberMark />
          <span className="hidden text-[14px] font-semibold tracking-tight lg:inline">Amartrack</span>
        </div>
        <Divider />
        <SessionMenu />
      </div>

      <Transport />

      <div className="flex min-w-0 items-center justify-end gap-1.5">
        <IconButton label="Undo (Ctrl Z)" onClick={() => void undo()} disabled={!session?.canUndo}>
          <Undo2 size={15} />
        </IconButton>
        <IconButton label="Redo (Ctrl Shift Z)" onClick={() => void redo()} disabled={!session?.canRedo}>
          <Redo2 size={15} />
        </IconButton>
        <Divider className="mx-1" />
        <RecordButton />
        <AgentPill />
        <MasterMeter />
        <IconButton label={`${railOpen ? 'Hide' : 'Show'} agent rail (Ctrl B)`} active={railOpen} onClick={() => setSetting('railOpen', !railOpen)}>
          <PanelRight size={15} />
        </IconButton>
        <IconButton label="Settings (Ctrl ,)" onClick={() => openSettings()}>
          <Settings size={15} />
        </IconButton>
      </div>
    </header>
  );
}

export { Kbd };
