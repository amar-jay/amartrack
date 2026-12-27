import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Piano,
  AudioWaveform,
  Sliders,
  Cpu,
  Loader2,
  RefreshCw,
  Sparkles,
  Check,
  RotateCcw,
  Repeat,
  Volume2,
  X,
  Keyboard,
} from 'lucide-react';
import { BottomDockTab, useStudioStore } from './store/studioStore';
import { TransportBar } from './components/TransportBar';
import { ArrangementView } from './components/ArrangementView';
import { PianoRoll } from './components/PianoRoll';
import { AudioClipEditor } from './components/AudioClipEditor';
import { MixerView } from './components/MixerView';
import { FxRackView } from './components/FxRackView';
import { AgentStudioPanel } from './components/AgentStudioPanel';

const DOCK_TABS: Array<{ id: BottomDockTab; label: string; shortcut: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'piano_roll', label: 'Piano Roll', shortcut: '1', icon: Piano },
  { id: 'audio_editor', label: 'Audio Editor', shortcut: '2', icon: AudioWaveform },
  { id: 'mixer', label: 'Mixer Console', shortcut: '3', icon: Sliders },
  { id: 'fx_rack', label: 'Tracktion FX Rack', shortcut: '4', icon: Cpu },
];

const SHORTCUTS = [
  { key: 'Space', desc: 'Play / Stop transport' },
  { key: 'L', desc: 'Toggle loop playback' },
  { key: 'A / B', desc: 'Switch Before / After A/B audition' },
  { key: 'S', desc: 'Split selected clip at playhead' },
  { key: 'D', desc: 'Duplicate selected clip' },
  { key: '1 – 4', desc: 'Switch Piano Roll / Audio / Mixer / FX Rack' },
  { key: 'Ctrl + Z', desc: 'Undo last session edit' },
  { key: 'Ctrl + Shift + Z', desc: 'Redo session edit' },
  { key: 'Ctrl + S', desc: 'Save native .tracktionedit file' },
  { key: 'Del / Backspace', desc: 'Delete selected MIDI note' },
  { key: '?', desc: 'Toggle this shortcuts guide' },
];

export const App: React.FC = () => {
  const {
    session,
    history,
    loading,
    bottomTab,
    rightPanelOpen,
    activeReviewTxId,
    auditionMode,
    isPlaying,
    selectedClipId,
    toast,
    init,
    setBottomTab,
    togglePlay,
    setLoop,
    setAuditionMode,
    loopTransactionRange,
    acceptTransaction,
    revertTransaction,
    splitClipAtPlayhead,
    duplicateClip,
    saveSession,
    undo,
    redo,
  } = useStudioStore();

  const [arrangementPct, setArrangementPct] = useState(54);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const mainColRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    init();
  }, [init]);

  // Global DAW Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const lower = e.key.toLowerCase();

      if ((e.metaKey || e.ctrlKey) && lower === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && lower === 's') {
        e.preventDefault();
        saveSession();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (lower === 'l') {
        const s = useStudioStore.getState().session;
        if (s) setLoop(!s.loopEnabled, s.loopStartBeat, s.loopEndBeat);
      } else if (lower === 'a' && useStudioStore.getState().activeReviewTxId) {
        e.preventDefault();
        setAuditionMode('before');
      } else if (lower === 'b' && useStudioStore.getState().activeReviewTxId) {
        e.preventDefault();
        setAuditionMode('after');
      } else if (lower === 's' && selectedClipId) {
        e.preventDefault();
        splitClipAtPlayhead(selectedClipId);
      } else if (lower === 'd' && selectedClipId) {
        e.preventDefault();
        duplicateClip(selectedClipId);
      } else if (e.key === '1') {
        setBottomTab('piano_roll');
      } else if (e.key === '2') {
        setBottomTab('audio_editor');
      } else if (e.key === '3') {
        setBottomTab('mixer');
      } else if (e.key === '4') {
        setBottomTab('fx_rack');
      } else if (e.key === '?') {
        setShortcutsOpen((v) => !v);
      } else if (e.key === 'Escape' && shortcutsOpen) {
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlay,
    undo,
    redo,
    saveSession,
    setLoop,
    setAuditionMode,
    selectedClipId,
    splitClipAtPlayhead,
    duplicateClip,
    setBottomTab,
    shortcutsOpen,
  ]);

  const pendingReviewTx = useMemo(() => {
    const active = activeReviewTxId ? history.find((h) => h.id === activeReviewTxId) : null;
    if (active && active.status === 'pending_review') return active;
    return history.find((h) => h.status === 'pending_review') || null;
  }, [history, activeReviewTxId]);

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = mainColRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100;
      setArrangementPct(Math.max(25, Math.min(75, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (loading) {
    return (
      <div className="h-screen w-screen bg-studio-bg flex flex-col items-center justify-center gap-3 text-studio-muted">
        <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
        <div className="text-sm font-medium text-studio-text">Booting Amartrack Tracktion Engine Studio...</div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="h-screen w-screen bg-studio-bg flex flex-col items-center justify-center gap-4 text-studio-muted p-6">
        <div className="text-lg font-bold text-studio-text">Tracktion Engine Backend Unavailable</div>
        <p className="text-xs text-center max-w-md">
          Start the studio backend with <code className="text-amber-300 font-mono">npm run dev</code> or{' '}
          <code className="text-amber-300 font-mono">npm start</code> and reconnect.
        </p>
        <button
          onClick={init}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 text-studio-bg text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-studio-bg text-studio-text overflow-hidden">
      {/* Top Studio Transport Bar */}
      <TransportBar onOpenShortcuts={() => setShortcutsOpen(true)} />

      {/* Main Workspace: Left DAW Stack (Review Bar + Arrangement + Resizable Bottom Dock) | Right AI Co-Producer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main ref={mainColRef} className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Pending AI Change Review Banner (Surfaces both Chat & Live MCP edits!) */}
          {pendingReviewTx && (
            <div className="shrink-0 bg-gradient-to-r from-violet-950/75 via-studio-elevated to-studio-surface border-b border-violet-500/40 px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                <span className="font-semibold text-violet-200 shrink-0">Pending Review:</span>
                <span className="text-studio-text font-medium truncate">{pendingReviewTx.title}</span>
                <span className="text-studio-muted text-[11px] font-mono truncate hidden md:inline">
                  ({pendingReviewTx.summary})
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={async () => {
                    await loopTransactionRange(pendingReviewTx.id);
                    await setAuditionMode('after', pendingReviewTx.id);
                    if (!useStudioStore.getState().isPlaying) await togglePlay();
                  }}
                  title="Loop only the bars changed by this edit"
                  className="flex items-center gap-1 px-2 py-1 rounded bg-studio-bg hover:bg-studio-panel border border-studio-border text-[11px] text-amber-300 transition"
                >
                  <Repeat className="w-3 h-3" /> Loop Bars
                </button>
                <button
                  onClick={async () => {
                    await setAuditionMode('before', pendingReviewTx.id);
                    if (!useStudioStore.getState().isPlaying) await togglePlay();
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border transition ${
                    auditionMode === 'before' && activeReviewTxId === pendingReviewTx.id && isPlaying
                      ? 'bg-rose-500 text-white border-rose-400'
                      : 'bg-studio-bg hover:bg-studio-panel text-studio-muted hover:text-studio-text border-studio-border'
                  }`}
                >
                  <Volume2 className="w-3 h-3" /> A: Before
                </button>
                <button
                  onClick={async () => {
                    await setAuditionMode('after', pendingReviewTx.id);
                    if (!useStudioStore.getState().isPlaying) await togglePlay();
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border transition ${
                    auditionMode === 'after' && activeReviewTxId === pendingReviewTx.id && isPlaying
                      ? 'bg-emerald-500 text-studio-bg border-emerald-400'
                      : 'bg-studio-bg hover:bg-studio-panel text-studio-muted hover:text-studio-text border-studio-border'
                  }`}
                >
                  <Volume2 className="w-3 h-3" /> B: After
                </button>
                <button
                  onClick={() => acceptTransaction(pendingReviewTx.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-500/45 text-emerald-300 text-[11px] font-semibold transition"
                >
                  <Check className="w-3 h-3" /> Keep
                </button>
                <button
                  onClick={() => revertTransaction(pendingReviewTx.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/45 text-rose-300 text-[11px] font-semibold transition"
                >
                  <RotateCcw className="w-3 h-3" /> Revert
                </button>
              </div>
            </div>
          )}

          {/* Upper Pane: Arrangement Timeline */}
          <div style={{ height: `${arrangementPct}%` }} className="flex flex-col min-h-[160px] shrink-0">
            <ArrangementView />
          </div>

          {/* Draggable Horizontal Split Handle */}
          <div
            onMouseDown={startSplitResize}
            title="Drag to resize Arrangement / Studio Dock"
            className="h-1.5 shrink-0 bg-studio-border/80 hover:bg-amber-400/70 cursor-row-resize transition-colors flex items-center justify-center group"
          >
            <div className="w-10 h-0.5 rounded-full bg-studio-dim group-hover:bg-studio-bg" />
          </div>

          {/* Lower Pane: Studio Dock (Piano Roll / Audio Editor / Mixer / FX Rack) */}
          <div className="flex-1 flex flex-col min-h-[180px] bg-studio-bg overflow-hidden">
            <div className="h-9 shrink-0 bg-studio-surface border-b border-studio-border px-2 flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {DOCK_TABS.map(({ id, label, shortcut, icon: Icon }) => (
                  <button
                    key={id}
                    onClick={() => setBottomTab(id)}
                    title={`${label} (Key: ${shortcut})`}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-md text-xs font-medium border-b-2 transition ${
                      bottomTab === id
                        ? 'border-amber-400 text-amber-300 bg-studio-bg'
                        : 'border-transparent text-studio-muted hover:text-studio-text'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="text-[10px] font-mono text-studio-dim pr-2 hidden lg:block">
                Rev #{session.revision} · {session.tracks.length} tracks
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {bottomTab === 'piano_roll' && <PianoRoll />}
              {bottomTab === 'audio_editor' && <AudioClipEditor />}
              {bottomTab === 'mixer' && <MixerView />}
              {bottomTab === 'fx_rack' && <FxRackView />}
            </div>
          </div>
        </main>

        {/* Right Sidebar: Collaborative AI Co-Producer + Change Review */}
        {rightPanelOpen && <AgentStudioPanel />}
      </div>

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <div
          onClick={() => setShortcutsOpen(false)}
          className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl bg-studio-elevated border border-studio-borderLight shadow-2xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-studio-text">
                <Keyboard className="w-4 h-4 text-amber-400" />
                <span>Amartrack Studio Shortcuts</span>
              </div>
              <button
                onClick={() => setShortcutsOpen(false)}
                className="p-1 rounded text-studio-muted hover:text-studio-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-studio-border/60 text-xs">
              {SHORTCUTS.map((sc) => (
                <div key={sc.key} className="py-1.5 flex items-center justify-between">
                  <span className="text-studio-muted">{sc.desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-studio-bg border border-studio-border font-mono text-[11px] text-amber-300">
                    {sc.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Studio Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 left-4 z-50 px-3.5 py-2 rounded-lg border shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-200'
              : toast.kind === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
                : 'bg-studio-elevated/95 border-studio-borderLight text-studio-text'
          }`}
        >
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
};

export default App;
