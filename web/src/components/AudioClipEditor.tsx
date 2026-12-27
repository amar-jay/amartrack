import React, { useMemo, useRef } from 'react';
import { AudioWaveform, Scissors, Upload, Sparkles } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { Clip, Track } from '../types';

export const AudioClipEditor: React.FC = () => {
  const {
    session,
    selectedClipId,
    selectedTrackId,
    updateClip,
    splitClipAtPlayhead,
    generateAudioClip,
    uploadAudioFile,
    addTrack,
  } = useStudioStore();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const { track, clip } = useMemo(() => {
    if (!session) return { track: null as Track | null, clip: null as Clip | null };
    for (const t of session.tracks) {
      for (const c of t.clips) {
        if (c.id === selectedClipId && c.type === 'audio') return { track: t, clip: c };
      }
    }
    const audioTrack =
      session.tracks.find((t) => t.id === selectedTrackId && t.type === 'audio') ||
      session.tracks.find((t) => t.type === 'audio') ||
      null;
    return { track: audioTrack, clip: audioTrack?.clips[0] || null };
  }, [session, selectedClipId, selectedTrackId]);

  if (!session) return null;

  const ensureAudioTrackAndGen = async (style: string) => {
    let tid = track?.id;
    if (!tid) {
      await addTrack('Audio Stem', 'audio', 'none');
      const updated = useStudioStore.getState().session;
      tid = updated?.tracks.find((t) => t.type === 'audio')?.id;
    }
    if (tid) {
      await generateAudioClip(tid, style, 0, style === 'synth_riser' ? 2 : 4);
    }
  };

  if (!clip || !track) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4 p-6 text-studio-muted">
        <AudioWaveform className="w-8 h-8 text-emerald-400/70" />
        <p className="text-sm text-center max-w-md">
          No Audio Clip selected. Generate a Tracktion Engine audio stem or import a WAV file to edit waveforms, fades, gain, pitch, and time-stretch.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            onClick={() => ensureAudioTrackAndGen('vinyl_texture')}
            className="px-3 py-1.5 rounded-lg bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> Generate Vinyl Texture
          </button>
          <button
            onClick={() => ensureAudioTrackAndGen('synth_riser')}
            className="px-3 py-1.5 rounded-lg bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" /> Generate Synth Riser
          </button>
          <button
            onClick={() => ensureAudioTrackAndGen('ambient_stem')}
            className="px-3 py-1.5 rounded-lg bg-studio-panel hover:bg-studio-elevated border border-studio-border text-xs text-studio-text flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-400" /> Generate Ambient Stem
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" /> Import WAV
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".wav,audio/wav"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadAudioFile(f, track?.id);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    );
  }

  const peaks = clip.peaks || [];
  const gainDb = clip.gainDb ?? 0;
  const fadeIn = clip.fadeInBeats ?? 0;
  const fadeOut = clip.fadeOutBeats ?? 0;
  const pitchSt = clip.pitchSemitones ?? 0;
  const speedRatio = clip.speedRatio ?? 1;

  return (
    <div className="h-full flex flex-col bg-studio-bg">
      <div className="h-9 shrink-0 px-3 bg-studio-surface border-b border-studio-border flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <AudioWaveform className="w-3.5 h-3.5 text-emerald-400" />
          <span className="font-semibold text-studio-text">{track.name}</span>
          <span className="text-studio-dim">/</span>
          <span className="text-emerald-300 font-medium">{clip.name}</span>
          <span className="text-[10px] font-mono text-studio-muted">
            {clip.lengthBeats.toFixed(1)} beats
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => splitClipAtPlayhead(clip.id)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-text"
          >
            <Scissors className="w-3 h-3 text-cyan-400" /> Split at Playhead
          </button>
          <button
            onClick={() => ensureAudioTrackAndGen('synth_riser')}
            className="px-2 py-1 rounded bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-muted hover:text-studio-text"
          >
            + Riser Stem
          </button>
        </div>
      </div>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 overflow-auto">
        {/* Waveform Display with Fade Envelopes */}
        <div className="lg:col-span-8 rounded-xl bg-studio-surface border border-studio-border p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[11px] text-studio-muted mb-2">
            <span>Tracktion WaveAudioClip Waveform</span>
            <span className="font-mono text-studio-dim truncate max-w-[260px]">
              {clip.sourceFile?.split('/').pop()}
            </span>
          </div>
          <div className="relative flex-1 min-h-[120px] rounded-lg bg-studio-bg border border-studio-border overflow-hidden">
            <svg viewBox="0 0 160 100" preserveAspectRatio="none" className="w-full h-full">
              <line x1="0" y1="50" x2="160" y2="50" stroke="#272e3e" strokeWidth="0.6" />
              {peaks.map((amp, i) => {
                const scaled = Math.min(1, amp * Math.pow(10, gainDb / 20));
                const h = Math.max(2, scaled * 90);
                return (
                  <rect
                    key={i}
                    x={i}
                    y={50 - h / 2}
                    width={0.78}
                    height={h}
                    fill="#10b981"
                    fillOpacity={0.85}
                  />
                );
              })}
              {/* Fade-In Envelope Overlay */}
              {fadeIn > 0 && (
                <polygon
                  points={`0,0 ${(fadeIn / Math.max(1, clip.lengthBeats)) * 160},0 0,100`}
                  fill="#0c0e12"
                  fillOpacity={0.65}
                />
              )}
              {/* Fade-Out Envelope Overlay */}
              {fadeOut > 0 && (
                <polygon
                  points={`160,0 ${160 - (fadeOut / Math.max(1, clip.lengthBeats)) * 160},0 160,100`}
                  fill="#0c0e12"
                  fillOpacity={0.65}
                />
              )}
            </svg>
          </div>
        </div>

        {/* Audio DSP Parameters */}
        <div className="lg:col-span-4 rounded-xl bg-studio-surface border border-studio-border p-3 space-y-3">
          <div className="text-xs font-semibold text-studio-text">Clip Audio Controls</div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-studio-muted">Clip Gain</span>
              <span className="font-mono text-amber-300">{gainDb.toFixed(1)} dB</span>
            </div>
            <input
              type="range"
              min={-36}
              max={12}
              step={0.5}
              value={gainDb}
              onChange={(e) => updateClip(clip.id, { gainDb: Number(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-studio-muted">Fade In</span>
                <span className="font-mono text-cyan-300">{fadeIn.toFixed(2)} b</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, clip.lengthBeats / 2)}
                step={0.25}
                value={fadeIn}
                onChange={(e) => updateClip(clip.id, { fadeInBeats: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-studio-muted">Fade Out</span>
                <span className="font-mono text-cyan-300">{fadeOut.toFixed(2)} b</span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, clip.lengthBeats / 2)}
                step={0.25}
                value={fadeOut}
                onChange={(e) => updateClip(clip.id, { fadeOutBeats: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-studio-muted">Pitch Shift</span>
                <span className="font-mono text-violet-300">
                  {pitchSt > 0 ? `+${pitchSt}` : pitchSt} st
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={1}
                value={pitchSt}
                onChange={(e) => updateClip(clip.id, { pitchSemitones: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-studio-muted">Speed</span>
                <span className="font-mono text-emerald-300">{speedRatio.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2.0}
                step={0.05}
                value={speedRatio}
                onChange={(e) => updateClip(clip.id, { speedRatio: Number(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
