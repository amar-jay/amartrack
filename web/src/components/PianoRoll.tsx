import React, { useMemo, useState } from 'react';
import {
  Wand2,
  Grid3X3,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  Trash2,
  Plus,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import {
  Clip,
  DRUM_PITCH_LABELS,
  MidiNote,
  midiPitchToName,
  Track,
} from '../types';

const SCALE_INTERVALS: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  pentatonic_minor: [0, 3, 5, 7, 10],
};

const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);
const DRUM_PITCHES = [56, 51, 50, 49, 47, 46, 45, 42, 39, 38, 37, 36];

const ROW_HEIGHT = 18;
const BEAT_WIDTH = 72;
const KEY_WIDTH = 74;

export const PianoRoll: React.FC = () => {
  const {
    session,
    history,
    activeReviewTxId,
    showDiffOverlay,
    selectedClipId,
    selectedTrackId,
    playheadBeat,
    snapBeats,
    setSnapBeats,
    setShowDiffOverlay,
    addNote,
    updateNote,
    deleteNotes,
    quantizeClip,
    humanizeClip,
    transposeClip,
    previewNote,
    addMidiClip,
  } = useStudioStore();

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

  const { track, clip } = useMemo(() => {
    if (!session) return { track: null as Track | null, clip: null as Clip | null };
    for (const t of session.tracks) {
      for (const c of t.clips) {
        if (c.id === selectedClipId) return { track: t, clip: c };
      }
    }
    const selTrack = session.tracks.find((t) => t.id === selectedTrackId) || session.tracks[0] || null;
    return { track: selTrack, clip: selTrack?.clips.find((c) => c.type === 'midi') || null };
  }, [session, selectedClipId, selectedTrackId]);

  // Extract note-level diff overlay for this clip from active transaction!
  const clipDiff = useMemo(() => {
    if (!activeReviewTxId || !showDiffOverlay || !clip) return null;
    const tx = history.find((h) => h.id === activeReviewTxId);
    if (!tx) return null;
    const mod = tx.diff.clipsModified.find((c) => c.clipId === clip.id);
    const isWholeClipAdded = tx.diff.clipsAdded.some((c) => c.clipId === clip.id);
    if (isWholeClipAdded) {
      return {
        addedIds: new Set((clip.notes || []).map((n) => n.id)),
        removedNotes: [] as MidiNote[],
        modifiedAfterIds: new Set<string>(),
        modifiedBeforeNotes: [] as MidiNote[],
      };
    }
    if (!mod) return null;
    return {
      addedIds: new Set(mod.notesAdded.map((n) => n.id)),
      removedNotes: mod.notesRemoved,
      modifiedAfterIds: new Set(mod.notesModified.map((m) => m.after.id)),
      modifiedBeforeNotes: mod.notesModified.map((m) => m.before),
    };
  }, [activeReviewTxId, showDiffOverlay, history, clip]);

  if (!session) return null;

  if (!track || !clip || clip.type !== 'midi') {
    return (
      <div className="h-full flex flex-col items-center justify-center text-studio-muted gap-3 p-6">
        <p className="text-sm">Select a MIDI clip in the Arrangement to edit notes in the Piano Roll.</p>
        {track && track.type !== 'audio' && (
          <button
            onClick={() => addMidiClip(track.id, `${track.name} Pattern`, 0, 8)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> Create 2-Bar MIDI Clip on {track.name}
          </button>
        )}
      </div>
    );
  }

  const isDrumTrack = track.type === 'drums' || track.instrumentPreset.startsWith('drum_kit');
  const pitches: number[] = isDrumTrack
    ? DRUM_PITCHES
    : Array.from({ length: 49 }, (_, i) => 84 - i); // C6 (84) down to C2 (36)

  const scaleSet = new Set(
    (SCALE_INTERVALS[session.keyScale] || SCALE_INTERVALS.minor).map(
      (iv) => (session.keyRoot + iv) % 12
    )
  );

  const notes = clip.notes || [];
  const totalWidth = Math.max(4, clip.lengthBeats) * BEAT_WIDTH;
  const totalHeight = pitches.length * ROW_HEIGHT;
  const relativePlayhead = playheadBeat - clip.startBeat;

  const handleGridDoubleClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rowIdx = Math.floor(y / ROW_HEIGHT);
    const pitch = pitches[Math.max(0, Math.min(pitches.length - 1, rowIdx))];
    const rawBeat = x / BEAT_WIDTH;
    const startBeat = Math.max(0, Math.floor(rawBeat / snapBeats) * snapBeats);

    previewNote(track.id, pitch, 96);
    await addNote(clip.id, {
      pitch,
      startBeat,
      lengthBeats: isDrumTrack ? 0.25 : Math.max(snapBeats, 0.5),
      velocity: 96,
    });
  };

  const handleNoteMouseDown = (note: MidiNote, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.button === 2) {
      deleteNotes(clip.id, [note.id]);
      return;
    }
    setSelectedNoteId(note.id);
    previewNote(track.id, note.pitch, note.velocity);

    const isResize = Boolean((e.target as HTMLElement).dataset.noteResize);
    const startX = e.clientX;
    const startY = e.clientY;

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mouseup', onUp);
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;

      if (isResize) {
        const nextLen = Math.max(
          snapBeats,
          Math.round((note.lengthBeats + dx / BEAT_WIDTH) / snapBeats) * snapBeats
        );
        updateNote(clip.id, note.id, { lengthBeats: nextLen });
      } else {
        const nextBeat = Math.max(
          0,
          Math.round((note.startBeat + dx / BEAT_WIDTH) / snapBeats) * snapBeats
        );
        const curRow = pitches.indexOf(note.pitch);
        const rowDelta = Math.round(dy / ROW_HEIGHT);
        const nextRow = Math.max(0, Math.min(pitches.length - 1, (curRow >= 0 ? curRow : 0) + rowDelta));
        const nextPitch = pitches[nextRow];
        updateNote(clip.id, note.id, { startBeat: nextBeat, pitch: nextPitch });
      }
    };
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="h-full flex flex-col bg-studio-bg select-none">
      {/* Piano Roll Toolbar */}
      <div className="h-9 shrink-0 px-3 bg-studio-surface border-b border-studio-border flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span
            style={{ backgroundColor: track.color }}
            className="w-2.5 h-2.5 rounded-full shrink-0"
          />
          <span className="font-semibold text-studio-text truncate">{track.name}</span>
          <span className="text-studio-dim">/</span>
          <span className="text-amber-300 font-medium truncate">{clip.name}</span>
          <span className="text-[10px] font-mono text-studio-muted bg-studio-panel px-1.5 py-0.5 rounded">
            {notes.length} notes
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Snap selector */}
          <div className="flex items-center gap-1 bg-studio-panel border border-studio-border rounded px-1.5 py-0.5 text-[11px]">
            <Grid3X3 className="w-3 h-3 text-studio-muted" />
            <select
              value={snapBeats}
              onChange={(e) => setSnapBeats(Number(e.target.value))}
              className="bg-transparent text-studio-text font-mono outline-none"
            >
              <option value={1} className="bg-studio-panel">1/4</option>
              <option value={0.5} className="bg-studio-panel">1/8</option>
              <option value={0.25} className="bg-studio-panel">1/16</option>
              <option value={0.125} className="bg-studio-panel">1/32</option>
            </select>
          </div>

          <button
            onClick={() => quantizeClip(clip.id, snapBeats, 1.0)}
            className="px-2 py-1 rounded bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-text transition"
            title="Quantize notes to current grid"
          >
            Quantize
          </button>

          <button
            onClick={() => humanizeClip(clip.id)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-text transition"
            title="Add natural micro-timing & velocity variation"
          >
            <Wand2 className="w-3 h-3 text-violet-400" />
            <span>Humanize</span>
          </button>

          {!isDrumTrack && (
            <div className="flex items-center gap-0.5 bg-studio-panel border border-studio-border rounded p-0.5">
              <button
                onClick={() => transposeClip(clip.id, -12)}
                className="px-1.5 py-0.5 hover:bg-studio-elevated rounded text-[10px] font-mono text-studio-muted hover:text-studio-text"
                title="Transpose -1 octave"
              >
                -12
              </button>
              <button
                onClick={() => transposeClip(clip.id, -1)}
                className="p-0.5 hover:bg-studio-elevated rounded text-studio-muted hover:text-studio-text"
                title="Transpose -1 semitone"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                onClick={() => transposeClip(clip.id, 1)}
                className="p-0.5 hover:bg-studio-elevated rounded text-studio-muted hover:text-studio-text"
                title="Transpose +1 semitone"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                onClick={() => transposeClip(clip.id, 12)}
                className="px-1.5 py-0.5 hover:bg-studio-elevated rounded text-[10px] font-mono text-studio-muted hover:text-studio-text"
                title="Transpose +1 octave"
              >
                +12
              </button>
            </div>
          )}

          {selectedNoteId && (
            <button
              onClick={() => {
                deleteNotes(clip.id, [selectedNoteId]);
                setSelectedNoteId(null);
              }}
              className="p-1 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
              title="Delete selected note"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          {activeReviewTxId && (
            <button
              onClick={() => setShowDiffOverlay(!showDiffOverlay)}
              className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition ${
                showDiffOverlay
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-studio-panel border-studio-border text-studio-muted'
              }`}
              title="Toggle AI Note Diff Overlay"
            >
              {showDiffOverlay ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span>AI Diff</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Grid + Keyboard */}
      <div className="flex-1 overflow-auto relative">
        <div className="flex" style={{ width: `${KEY_WIDTH + totalWidth}px`, minHeight: `${totalHeight}px` }}>
          {/* Sticky Piano Keys / Drum Labels */}
          <div
            style={{ width: `${KEY_WIDTH}px`, height: `${totalHeight}px` }}
            className="sticky left-0 z-20 shrink-0 bg-studio-surface border-r border-studio-border"
          >
            {pitches.map((pitch) => {
              const isBlack = !isDrumTrack && BLACK_KEYS.has(pitch % 12);
              const inScale = !isDrumTrack && scaleSet.has(pitch % 12);
              const label = isDrumTrack
                ? DRUM_PITCH_LABELS[pitch] || `Note ${pitch}`
                : midiPitchToName(pitch);
              const isC = !isDrumTrack && pitch % 12 === 0;

              return (
                <button
                  key={pitch}
                  onClick={() => previewNote(track.id, pitch, 100)}
                  style={{ height: `${ROW_HEIGHT}px` }}
                  className={`w-full px-2 flex items-center justify-between text-[10px] font-mono border-b border-studio-border/50 transition hover:bg-amber-500/25 ${
                    isBlack
                      ? 'bg-[#0e1117] text-studio-dim'
                      : isC
                        ? 'bg-studio-elevated text-amber-300 font-semibold'
                        : 'bg-studio-panel text-studio-muted'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  {inScale && (
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400/60 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Note Grid Canvas */}
          <div
            onDoubleClick={handleGridDoubleClick}
            onContextMenu={(e) => e.preventDefault()}
            style={{ width: `${totalWidth}px`, height: `${totalHeight}px` }}
            className="relative bg-studio-bg cursor-crosshair"
          >
            {/* Horizontal Pitch Rows */}
            {pitches.map((pitch, rowIdx) => {
              const isBlack = !isDrumTrack && BLACK_KEYS.has(pitch % 12);
              const inScale = !isDrumTrack && scaleSet.has(pitch % 12);
              return (
                <div
                  key={pitch}
                  style={{ top: `${rowIdx * ROW_HEIGHT}px`, height: `${ROW_HEIGHT}px` }}
                  className={`absolute left-0 right-0 border-b border-studio-border/40 pointer-events-none ${
                    isBlack
                      ? 'bg-black/25'
                      : inScale
                        ? 'bg-cyan-500/[0.03]'
                        : 'bg-transparent'
                  }`}
                />
              );
            })}

            {/* Vertical Beat & Sub-beat Grid Lines */}
            {Array.from({ length: Math.ceil(clip.lengthBeats * 4) }).map((_, stepIdx) => {
              const beat = stepIdx * 0.25;
              const isBar = stepIdx % (session.timeSigNumerator * 4) === 0;
              const isBeat = stepIdx % 4 === 0;
              return (
                <div
                  key={stepIdx}
                  style={{ left: `${beat * BEAT_WIDTH}px` }}
                  className={`absolute top-0 bottom-0 pointer-events-none border-l ${
                    isBar
                      ? 'border-studio-borderLight/90'
                      : isBeat
                        ? 'border-studio-border/80'
                        : 'border-studio-border/30'
                  }`}
                />
              );
            })}

            {/* AI Diff: Removed Notes (Rose Dashed Ghosts) */}
            {clipDiff?.removedNotes.map((rn) => {
              const rowIdx = pitches.indexOf(rn.pitch);
              if (rowIdx < 0) return null;
              return (
                <div
                  key={`rem_${rn.id}`}
                  style={{
                    left: `${rn.startBeat * BEAT_WIDTH}px`,
                    top: `${rowIdx * ROW_HEIGHT + 2}px`,
                    width: `${Math.max(10, rn.lengthBeats * BEAT_WIDTH - 1)}px`,
                    height: `${ROW_HEIGHT - 4}px`,
                  }}
                  title={`Removed by AI: ${midiPitchToName(rn.pitch)}`}
                  className="absolute rounded-sm border border-dashed border-rose-400 bg-rose-500/20 pointer-events-none z-10"
                />
              );
            })}

            {/* AI Diff: Previous Positions of Modified Notes */}
            {clipDiff?.modifiedBeforeNotes.map((bn) => {
              const rowIdx = pitches.indexOf(bn.pitch);
              if (rowIdx < 0) return null;
              return (
                <div
                  key={`modb_${bn.id}`}
                  style={{
                    left: `${bn.startBeat * BEAT_WIDTH}px`,
                    top: `${rowIdx * ROW_HEIGHT + 2}px`,
                    width: `${Math.max(10, bn.lengthBeats * BEAT_WIDTH - 1)}px`,
                    height: `${ROW_HEIGHT - 4}px`,
                  }}
                  className="absolute rounded-sm border border-dotted border-amber-300/70 bg-amber-400/10 pointer-events-none z-10"
                />
              );
            })}

            {/* Actual Active MIDI Notes */}
            {notes.map((n) => {
              const rowIdx = pitches.indexOf(n.pitch);
              if (rowIdx < 0) return null;
              const isSelected = n.id === selectedNoteId;
              const isAdded = clipDiff?.addedIds.has(n.id);
              const isModified = clipDiff?.modifiedAfterIds.has(n.id);
              const bgColor = isAdded
                ? '#10b981'
                : isModified
                  ? '#a855f7'
                  : track.color;

              return (
                <div
                  key={n.id}
                  onMouseDown={(e) => handleNoteMouseDown(n, e)}
                  style={{
                    left: `${n.startBeat * BEAT_WIDTH}px`,
                    top: `${rowIdx * ROW_HEIGHT + 1.5}px`,
                    width: `${Math.max(12, n.lengthBeats * BEAT_WIDTH - 1)}px`,
                    height: `${ROW_HEIGHT - 3}px`,
                    backgroundColor: bgColor,
                    opacity: 0.65 + (n.velocity / 127) * 0.35,
                  }}
                  title={`${midiPitchToName(n.pitch)} | Beat ${n.startBeat.toFixed(2)} | Vel ${n.velocity} (Right-click to delete)`}
                  className={`absolute rounded-[3px] border cursor-grab active:cursor-grabbing flex items-center justify-between px-1 overflow-hidden z-10 ${
                    isSelected
                      ? 'border-white ring-1 ring-white shadow-md z-20'
                      : isAdded
                        ? 'border-emerald-200 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                        : 'border-black/40'
                  }`}
                >
                  <span className="text-[9px] font-mono font-bold text-studio-bg truncate pointer-events-none">
                    {!isDrumTrack && n.lengthBeats * BEAT_WIDTH > 28 ? midiPitchToName(n.pitch) : ''}
                  </span>
                  <div
                    data-note-resize="true"
                    className="w-1.5 h-full cursor-ew-resize hover:bg-white/50 shrink-0"
                  />
                </div>
              );
            })}

            {/* Relative Playhead */}
            {relativePlayhead >= 0 && relativePlayhead <= clip.lengthBeats && (
              <div
                style={{ left: `${relativePlayhead * BEAT_WIDTH}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-400 z-30"
              />
            )}
          </div>
        </div>
      </div>

      {/* Velocity Strip Footer */}
      <div className="h-14 shrink-0 bg-studio-surface border-t border-studio-border flex items-stretch overflow-x-auto">
        <div
          style={{ width: `${KEY_WIDTH}px` }}
          className="shrink-0 border-r border-studio-border px-2 flex flex-col justify-center text-[10px] font-mono text-studio-dim"
        >
          <span>VELOCITY</span>
          <span className="text-[9px] text-studio-muted">Dbl-click grid</span>
        </div>
        <div style={{ width: `${totalWidth}px` }} className="relative h-full bg-studio-bg/60">
          {notes.map((n) => {
            const pct = Math.round((n.velocity / 127) * 100);
            return (
              <div
                key={`vel_${n.id}`}
                onClick={() => {
                  const nextVel = n.velocity > 110 ? 72 : Math.min(127, n.velocity + 15);
                  updateNote(clip.id, n.id, { velocity: nextVel });
                }}
                style={{
                  left: `${n.startBeat * BEAT_WIDTH + 2}px`,
                  height: `${Math.max(12, pct)}%`,
                  backgroundColor: track.color,
                }}
                title={`Velocity ${n.velocity} (click to cycle)`}
                className="absolute bottom-0 w-1.5 rounded-t-sm opacity-80 hover:opacity-100 cursor-pointer"
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
