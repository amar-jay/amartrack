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
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { audioPlayer } from '../audio/AudioPlayer';
import { formatBarBeat, NOTE_NAMES } from '../types';

const SCALES = ['minor', 'major', 'dorian', 'mixolydian', 'harmonic_minor', 'pentatonic_minor'];

export const TransportBar: React.FC = () => {
  const {
    session,
    isPlaying,
    isRenderingAudio,
    playheadBeat,
    auditionMode,
    activeReviewTxId,
    engineConnected,
    togglePlay,
    stopPlayback,
    seekBeat,
    setTempo,
    setKey,
    setLoop,
    undo,
    redo,
    loadTemplate,
    saveSession,
    uploadAudioFile,
    setAuditionMode,
  } = useStudioStore();

  const [bpmDraft, setBpmDraft] = useState('88');
  const [meters, setMeters] = useState({ left: 0, right: 0 });
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  if (!session) return null;

  const commitBpm = () => {
    const val = Number(bpmDraft);
    if (!Number.isNaN(val) && val >= 40 && val <= 240 && Math.abs(val - session.tempo) > 0.1) {
      setTempo(val);
    } else {
      setBpmDraft(String(Math.round(session.tempo)));
    }
  };

  return (
    <header className="h-14 shrink-0 bg-studio-surface border-b border-studio-border px-3 flex items-center justify-between gap-3 select-none z-30">
      {/* Left: Brand & Session Menu */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <AudioWaveform className="w-4 h-4 text-studio-bg stroke-[2.5]" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="font-bold tracking-tight text-sm text-studio-text">Amartrack</span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                  engineConnected
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                }`}
              >
                {engineConnected ? 'Tracktion Engine' : 'Offline'}
              </span>
            </div>
            <div className="text-[11px] text-studio-muted truncate max-w-[180px]">{session.name}</div>
          </div>
        </div>

        <div className="h-6 w-px bg-studio-border" />

        {/* Templates dropdown */}
        <div className="relative">
          <button
            onClick={() => setTemplateMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>Sessions</span>
          </button>
          {templateMenuOpen && (
            <div
              className="absolute left-0 top-full mt-1.5 w-56 rounded-lg bg-studio-elevated border border-studio-borderLight shadow-2xl py-1 z-50"
              onMouseLeave={() => setTemplateMenuOpen(false)}
            >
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
                <span>Late Night Lo-Fi (D Minor)</span>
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
                  loadTemplate('empty');
                }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-studio-panel flex items-center justify-between border-t border-studio-border mt-1"
              >
                <span>Blank Studio Session</span>
                <span className="text-[10px] text-studio-muted font-mono">100 BPM</span>
              </button>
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
      <div className="flex items-center gap-2 bg-studio-bg border border-studio-border rounded-xl px-2.5 py-1.5 shadow-inner">
        <button
          onClick={() => seekBeat(session.loopStartBeat)}
          title="Return to loop start"
          className="p-1.5 rounded-md text-studio-muted hover:text-studio-text hover:bg-studio-panel transition"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={togglePlay}
          title="Play / Pause (Space)"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-xs transition ${
            isPlaying
              ? 'bg-emerald-500 text-studio-bg shadow-lg shadow-emerald-500/25'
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
          title="Stop & Reset"
          className="p-1.5 rounded-md text-studio-muted hover:text-studio-text hover:bg-studio-panel transition"
        >
          <Square className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setLoop(!session.loopEnabled, session.loopStartBeat, session.loopEndBeat)}
          title="Toggle Loop"
          className={`p-1.5 rounded-md border transition ${
            session.loopEnabled
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
              : 'border-transparent text-studio-muted hover:text-studio-text'
          }`}
        >
          <Repeat className="w-3.5 h-3.5" />
        </button>

        <div className="h-5 w-px bg-studio-border mx-1" />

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
            className="w-9 bg-transparent font-mono text-xs font-semibold text-studio-text text-right outline-none"
          />
          <span className="text-[10px] font-mono text-studio-muted">BPM</span>
        </div>

        {/* Time Sig */}
        <div className="px-2 py-0.5 rounded bg-studio-surface border border-studio-border font-mono text-xs text-studio-muted">
          {session.timeSigNumerator}/{session.timeSigDenominator}
        </div>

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

        {/* Live Stereo VU Meter */}
        <div className="flex flex-col gap-1 w-14 pl-1" title="Master Output Level">
          <div className="h-1.5 rounded-full bg-studio-panel overflow-hidden">
            <div
              className="h-full transition-all duration-75 rounded-full"
              style={{
                width: `${Math.round(meters.left * 100)}%`,
                background:
                  meters.left > 0.85
                    ? '#f43f5e'
                    : meters.left > 0.65
                      ? '#f59e0b'
                      : '#10b981',
              }}
            />
          </div>
          <div className="h-1.5 rounded-full bg-studio-panel overflow-hidden">
            <div
              className="h-full transition-all duration-75 rounded-full"
              style={{
                width: `${Math.round(meters.right * 100)}%`,
                background:
                  meters.right > 0.85
                    ? '#f43f5e'
                    : meters.right > 0.65
                      ? '#f59e0b'
                      : '#10b981',
              }}
            />
          </div>
        </div>
      </div>

      {/* Right: Active A/B Audition Pill + File Actions */}
      <div className="flex items-center gap-2">
        {activeReviewTxId && (
          <div className="flex items-center gap-1 bg-violet-500/15 border border-violet-500/40 rounded-lg p-0.5 text-[11px]">
            <span className="px-1.5 text-violet-300 font-medium flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> A/B
            </span>
            <button
              onClick={() => setAuditionMode('before')}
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
              className={`px-2 py-0.5 rounded font-medium transition ${
                auditionMode === 'after'
                  ? 'bg-emerald-500 text-studio-bg'
                  : 'text-studio-muted hover:text-studio-text'
              }`}
            >
              After
            </button>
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
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
        >
          <Upload className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden xl:inline">Import WAV</span>
        </button>

        <button
          onClick={saveSession}
          title="Save native .tracktionedit file"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
        >
          <Save className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden xl:inline">Save</span>
        </button>

        <a
          href={`/api/engine/audio/export?name=${encodeURIComponent(session.name)}`}
          download
          title="Export Tracktion Engine Master WAV"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text transition"
        >
          <Download className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden xl:inline">Export WAV</span>
        </a>
      </div>
    </header>
  );
};
