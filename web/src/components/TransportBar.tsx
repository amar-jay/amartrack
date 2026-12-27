import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  Repeat,
  SkipBack,
  Undo2,
  Redo2,
  Save,
  Download,
  Upload,
  Sparkles,
  Loader2,
  AudioWaveform,
  FolderOpen,
  FilePlus2,
  Check,
  RotateCcw,
  HelpCircle,
  PanelRightClose,
  PanelRightOpen,
  FileAudio,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { audioPlayer } from '../audio/AudioPlayer';
import { formatBarBeat, NOTE_NAMES } from '../types';

const SCALES = ['minor', 'major', 'dorian', 'mixolydian', 'harmonic_minor', 'pentatonic_minor'];
const TIME_SIGS = [
  { label: '4/4', num: 4, den: 4 },
  { label: '3/4', num: 3, den: 4 },
  { label: '6/8', num: 6, den: 8 },
];

export const TransportBar: React.FC<{ onOpenShortcuts: () => void }> = ({ onOpenShortcuts }) => {
  const {
    session,
    savedSessions,
    history,
    isPlaying,
    isRenderingAudio,
    playheadBeat,
    auditionMode,
    activeReviewTxId,
    engineConnected,
    rightPanelOpen,
    togglePlay,
    stopPlayback,
    seekBeat,
    setTempo,
    setTimeSignature,
    setKey,
    setLoop,
    undo,
    redo,
    loadTemplate,
    loadSavedSession,
    fetchSavedSessions,
    newSession,
    saveSession,
    uploadAudioFile,
    setAuditionMode,
    acceptTransaction,
    revertTransaction,
    setRightPanelOpen,
  } = useStudioStore();

  const [bpmDraft, setBpmDraft] = useState('88');
  const [meters, setMeters] = useState({ left: 0, right: 0, peakLeft: 0, peakRight: 0 });
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newName, setNewName] = useState('Midnight Idea');
  const [newTempo, setNewTempo] = useState(110);
  const [newKeyRoot, setNewKeyRoot] = useState(2);
  const [newKeyScale, setNewKeyScale] = useState('minor');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (session) setBpmDraft(String(Math.round(session.tempo)));
  }, [session?.tempo]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setMeters(audioPlayer.getMeterLevels());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (!templateMenuOpen) return;
    fetchSavedSessions();
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [templateMenuOpen, fetchSavedSessions]);

  if (!session) return null;

  const activeTx = activeReviewTxId ? history.find((h) => h.id === activeReviewTxId) || null : null;

  const commitBpm = () => {
    const val = Number(bpmDraft);
    if (!Number.isNaN(val) && val >= 40 && val <= 240 && Math.abs(val - session.tempo) > 0.1) {
      setTempo(val);
    } else {
      setBpmDraft(String(Math.round(session.tempo)));
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    await newSession(newName.trim() || 'Untitled Session', newTempo, newKeyRoot, newKeyScale);
    setNewSessionOpen(false);
  };

  return (
    <>
      <header className="h-14 shrink-0 studio-panel-gloss border-b border-studio-border px-3 flex items-center justify-between gap-2 select-none z-30">
        {/* Left: Brand & Session Menu */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-500/20 shrink-0">
              <AudioWaveform className="w-4 h-4 text-studio-bg stroke-[2.5]" />
            </div>
            <div className="leading-tight min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold tracking-tight text-sm text-studio-text">Amartrack</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border flex items-center gap-1 ${
                    engineConnected
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      engineConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                    }`}
                  />
                  {engineConnected ? 'Tracktion' : 'Offline'}
                </span>
              </div>
              <div className="text-[11px] text-studio-muted truncate max-w-[165px]" title={session.name}>
                {session.name}
              </div>
            </div>
          </div>

          <div className="h-6 w-px bg-studio-border" />

          {/* Sessions dropdown (Templates + New + Saved .tracktionedit) */}
          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition ${
                templateMenuOpen
                  ? 'bg-studio-elevated border-amber-500/50 text-amber-300'
                  : 'bg-studio-panel hover:bg-studio-elevated border-studio-border text-studio-text'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>Sessions</span>
            </button>
            {templateMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-64 rounded-xl bg-studio-elevated border border-studio-borderLight shadow-2xl py-1.5 z-50">
                <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-studio-dim font-semibold">
                  Starter Templates
                </div>
                <button
                  onClick={() => {
                    setTemplateMenuOpen(false);
                    loadTemplate('lofi_sketch');
                  }}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-studio-panel flex items-center justify-between"
                >
                  <span>Late Night Lo-Fi (Dm)</span>
                  <span className="text-[10px] text-studio-muted font-mono">88 BPM</span>
                </button>
                <button
                  onClick={() => {
                    setTemplateMenuOpen(false);
                    loadTemplate('house_groove');
                  }}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-studio-panel flex items-center justify-between"
                >
                  <span>Midnight House Sketch</span>
                  <span className="text-[10px] text-studio-muted font-mono">124 BPM</span>
                </button>

                <button
                  onClick={() => {
                    setTemplateMenuOpen(false);
                    setNewSessionOpen(true);
                  }}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-studio-panel flex items-center gap-2 text-amber-300 border-t border-studio-border mt-1"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>New Custom Session...</span>
                </button>

                {savedSessions.length > 0 && (
                  <>
                    <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-studio-dim font-semibold border-t border-studio-border mt-1">
                      Saved .tracktionedit Projects
                    </div>
                    <div className="max-h-40 overflow-y-auto">
                      {savedSessions.map((s) => (
                        <button
                          key={s.filePath}
                          onClick={() => {
                            setTemplateMenuOpen(false);
                            loadSavedSession(s.filePath);
                          }}
                          className="w-full text-left px-3 py-1.5 text-xs hover:bg-studio-panel flex items-center justify-between gap-2"
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <FileAudio className="w-3 h-3 text-cyan-400 shrink-0" />
                            <span className="truncate">{s.name}</span>
                          </span>
                          <span className="text-[9px] font-mono text-studio-dim shrink-0">
                            {Math.max(1, Math.round(s.sizeBytes / 1024))}KB
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Undo / Redo */}
          <div className="flex items-center gap-1">
            <button
              onClick={undo}
              disabled={!session.canUndo}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-md bg-studio-panel border border-studio-border text-studio-text hover:bg-studio-elevated disabled:opacity-35 disabled:cursor-not-allowed transition"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={redo}
              disabled={!session.canRedo}
              title="Redo (Ctrl+Shift+Z)"
              className="p-1.5 rounded-md bg-studio-panel border border-studio-border text-studio-text hover:bg-studio-elevated disabled:opacity-35 disabled:cursor-not-allowed transition"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Center: Studio Transport LCD + Controls */}
        <div className="flex items-center gap-1.5 bg-studio-bg border border-studio-border rounded-xl px-2.5 py-1.5 shadow-inner">
          <button
            onClick={() => seekBeat(session.loopStartBeat)}
            title="Return to loop start (Home)"
            className="p-1.5 rounded-md text-studio-muted hover:text-studio-text hover:bg-studio-panel transition"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={togglePlay}
            title="Play / Pause (Space)"
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-xs transition ${
              isPlaying
                ? auditionMode === 'before'
                  ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/25'
                  : 'bg-emerald-500 text-studio-bg shadow-lg shadow-emerald-500/25'
                : 'bg-amber-500 hover:bg-amber-400 text-studio-bg shadow-lg shadow-amber-500/20'
            }`}
          >
            {isRenderingAudio ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isPlaying ? (
              <Square className="w-3 h-3 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isRenderingAudio ? 'Render' : isPlaying ? 'Stop' : 'Play'}</span>
          </button>

          <button
            onClick={stopPlayback}
            title="Stop & Reset to Loop Start"
            className="p-1.5 rounded-md text-studio-muted hover:text-studio-text hover:bg-studio-panel transition"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setLoop(!session.loopEnabled, session.loopStartBeat, session.loopEndBeat)}
            title="Toggle Loop (L)"
            className={`p-1.5 rounded-md border transition ${
              session.loopEnabled
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <div className="h-5 w-px bg-studio-border mx-0.5" />

          {/* Bar:Beat:Tick LCD */}
          <div className="px-2.5 py-0.5 rounded bg-studio-surface border border-studio-border font-mono text-sm font-semibold text-amber-300 tracking-wider min-w-[82px] text-center">
            {formatBarBeat(playheadBeat, session.timeSigNumerator)}
          </div>

          {/* BPM */}
          <div className="flex items-center gap-1 bg-studio-surface border border-studio-border rounded px-2 py-0.5">
            <input
              type="text"
              value={bpmDraft}
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => e.key === 'Enter' && commitBpm()}
              title="Tempo (40–240 BPM)"
              className="w-9 bg-transparent font-mono text-xs font-semibold text-studio-text text-right outline-none"
            />
            <span className="text-[10px] font-mono text-studio-muted">BPM</span>
          </div>

          {/* Time Sig Selector */}
          <select
            value={`${session.timeSigNumerator}/${session.timeSigDenominator}`}
            onChange={(e) => {
              const [n, d] = e.target.value.split('/').map(Number);
              if (n && d) setTimeSignature(n, d);
            }}
            title="Time Signature"
            className="px-1.5 py-0.5 rounded bg-studio-surface border border-studio-border font-mono text-xs text-studio-muted hover:text-studio-text outline-none cursor-pointer"
          >
            {TIME_SIGS.map((ts) => (
              <option key={ts.label} value={ts.label} className="bg-studio-panel text-studio-text">
                {ts.label}
              </option>
            ))}
          </select>

          {/* Key / Scale */}
          <div className="flex items-center gap-1 bg-studio-surface border border-studio-border rounded px-1.5 py-0.5">
            <select
              value={session.keyRoot}
              onChange={(e) => setKey(Number(e.target.value), session.keyScale)}
              className="bg-transparent text-xs font-mono font-semibold text-cyan-300 outline-none cursor-pointer"
            >
              {NOTE_NAMES.map((n, idx) => (
                <option key={n} value={idx} className="bg-studio-panel text-studio-text">
                  {n}
                </option>
              ))}
            </select>
            <select
              value={session.keyScale}
              onChange={(e) => setKey(session.keyRoot, e.target.value)}
              className="bg-transparent text-xs text-studio-muted outline-none cursor-pointer"
            >
              {SCALES.map((s) => (
                <option key={s} value={s} className="bg-studio-panel text-studio-text">
                  {s.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>

          {/* Live Stereo VU Meter with Peak Hold */}
          <div className="flex flex-col gap-1 w-16 pl-1" title="Master Output Level (L / R)">
            {[
              { val: meters.left, peak: meters.peakLeft },
              { val: meters.right, peak: meters.peakRight },
            ].map((ch, idx) => (
              <div key={idx} className="relative h-1.5 rounded-full bg-studio-panel overflow-hidden">
                <div
                  className="h-full rounded-full transition-[width] duration-75"
                  style={{
                    width: `${Math.round(ch.val * 100)}%`,
                    background:
                      ch.val > 0.88
                        ? '#f43f5e'
                        : ch.val > 0.68
                          ? '#f59e0b'
                          : '#10b981',
                  }}
                />
                {ch.peak > 0.02 && (
                  <div
                    style={{ left: `calc(${Math.min(98, Math.round(ch.peak * 100))}% - 1px)` }}
                    className={`absolute top-0 bottom-0 w-[2px] ${
                      ch.peak > 0.88 ? 'bg-rose-400' : 'bg-amber-200'
                    }`}
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right: Active A/B Audition Pill + File Actions */}
        <div className="flex items-center gap-1.5">
          {activeTx && (
            <div className="flex items-center gap-1 bg-violet-500/15 border border-violet-500/40 rounded-lg p-0.5 text-[11px]">
              <span className="px-1.5 text-violet-300 font-medium flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> A/B
              </span>
              <button
                onClick={() => setAuditionMode('before')}
                title="Audition Before (Key: A)"
                className={`px-2 py-0.5 rounded font-medium transition ${
                  auditionMode === 'before'
                    ? 'bg-rose-500 text-white'
                    : 'text-studio-muted hover:text-studio-text'
                }`}
              >
                Before
              </button>
              <button
                onClick={() => setAuditionMode('after')}
                title="Audition After (Key: B)"
                className={`px-2 py-0.5 rounded font-medium transition ${
                  auditionMode === 'after'
                    ? 'bg-emerald-500 text-studio-bg'
                    : 'text-studio-muted hover:text-studio-text'
                }`}
              >
                After
              </button>
              {activeTx.status === 'pending_review' && (
                <>
                  <div className="h-3.5 w-px bg-violet-500/30 mx-0.5" />
                  <button
                    onClick={() => acceptTransaction(activeTx.id)}
                    title="Keep AI Changes"
                    className="p-1 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-300 transition"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => revertTransaction(activeTx.id)}
                    title="Revert AI Changes"
                    className="p-1 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,audio/wav"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadAudioFile(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            title="Import WAV Audio Clip"
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden 2xl:inline">Import WAV</span>
          </button>

          <button
            onClick={saveSession}
            title="Save native .tracktionedit file (Ctrl+S)"
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
          >
            <Save className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden 2xl:inline">Save</span>
          </button>

          <a
            href={`/api/engine/audio/export?name=${encodeURIComponent(session.name)}`}
            download
            title="Export Tracktion Engine Master WAV"
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden 2xl:inline">Export</span>
          </a>

          <button
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts (?)"
            className="p-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-muted hover:text-studio-text transition"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setRightPanelOpen(!rightPanelOpen)}
            title={rightPanelOpen ? 'Collapse AI Co-Producer Sidebar' : 'Expand AI Co-Producer Sidebar'}
            className={`p-1.5 rounded-md border transition ${
              rightPanelOpen
                ? 'bg-violet-500/15 border-violet-500/40 text-violet-300'
                : 'bg-studio-panel border-studio-border text-studio-muted hover:text-studio-text'
            }`}
          >
            {rightPanelOpen ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* New Custom Session Modal */}
      {newSessionOpen && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSession}
            className="w-full max-w-md rounded-xl bg-studio-elevated border border-studio-borderLight shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-studio-text flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-amber-400" />
              New Tracktion Engine Session
            </h3>

            <div className="space-y-1">
              <label className="text-xs text-studio-muted">Session Name</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 rounded-lg bg-studio-bg border border-studio-border text-sm text-studio-text outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs text-studio-muted">Tempo (BPM)</label>
                <input
                  type="number"
                  min={40}
                  max={240}
                  value={newTempo}
                  onChange={(e) => setNewTempo(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-lg bg-studio-bg border border-studio-border text-xs font-mono text-studio-text outline-none focus:border-amber-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-studio-muted">Key Root</label>
                <select
                  value={newKeyRoot}
                  onChange={(e) => setNewKeyRoot(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-lg bg-studio-bg border border-studio-border text-xs font-mono text-studio-text outline-none"
                >
                  {NOTE_NAMES.map((n, i) => (
                    <option key={n} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-studio-muted">Scale</label>
                <select
                  value={newKeyScale}
                  onChange={(e) => setNewKeyScale(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg bg-studio-bg border border-studio-border text-xs text-studio-text outline-none"
                >
                  {SCALES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewSessionOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-studio-panel text-xs text-studio-muted hover:text-studio-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-studio-bg"
              >
                Create Session
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
