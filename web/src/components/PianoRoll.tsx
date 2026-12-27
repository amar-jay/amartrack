import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wand2,
  Grid3X3,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  Trash2,
  Plus,
  ZoomIn,
  ZoomOut,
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
const KEY_WIDTH = 74;

interface DragPreview {
  noteId: string;
  pitch: number;
  startBeat: number;
  lengthBeats: number;
}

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
    seekBeat,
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
  const [beatWidth, setBeatWidth] = useState(72);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [velDrafts, setVelDrafts] = useState<Record<string, number>>({});

  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const velScrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledClipRef = useRef<string | null>(null);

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

  const isDrumTrack = Boolean(track && (track.type === 'drums' || track.instrumentPreset.startsWith('drum_kit')));
  const pitches: number[] = useMemo(
    () => (isDrumTrack ? DRUM_PITCHES : Array.from({ length: 61 }, (_, i) => 96 - i)), // C7 (96) down to C2 (36)
    [isDrumTrack]
  );

  // Auto-scroll vertically to the clip's active pitch range whenever clip changes
  useEffect(() => {
    if (!clip || clip.type !== 'midi' || lastScrolledClipRef.current === clip.id) return;
    lastScrolledClipRef.current = clip.id;
    setSelectedNoteId(null);

    const container = gridScrollRef.current;
    if (!container) return;

    const notes = clip.notes || [];
    let targetPitch = isDrumTrack ? 42 : 60;
    if (notes.length > 0) {
      const avg = notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length;
      targetPitch = Math.round(avg);
    }
    const rowIdx = pitches.findIndex((p) => p <= targetPitch);
    const centerY = (rowIdx >= 0 ? rowIdx : Math.floor(pitches.length / 2)) * ROW_HEIGHT;
    const scrollTarget = Math.max(0, centerY - container.clientHeight / 2 + ROW_HEIGHT);
    requestAnimationFrame(() => {
      container.scrollTop = scrollTarget;
    });
  }, [clip, isDrumTrack, pitches]);

  // Delete / Backspace shortcut for selected MIDI note
  useEffect(() => {
    if (!selectedNoteId || !clip) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteNotes(clip.id, [selectedNoteId]);
        setSelectedNoteId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNoteId, clip, deleteNotes]);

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

  const bpb = Math.max(1, session.timeSigNumerator || 4);
  const scaleSet = new Set(
    (SCALE_INTERVALS[session.keyScale] || SCALE_INTERVALS.minor).map(
      (iv) => (session.keyRoot + iv) % 12
    )
  );

  const notes = clip.notes || [];
  const selectedNote = notes.find((n) => n.id === selectedNoteId) || null;
  const totalWidth = Math.max(4, clip.lengthBeats) * beatWidth;
  const totalHeight = pitches.length * ROW_HEIGHT;
  const relativePlayhead = playheadBeat - clip.startBeat;

  const handleGridDoubleClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rowIdx = Math.floor(y / ROW_HEIGHT);
    const pitch = pitches[Math.max(0, Math.min(pitches.length - 1, rowIdx))];
    const rawBeat = x / beatWidth;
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
      if (selectedNoteId === note.id) setSelectedNoteId(null);
      return;
    }
    setSelectedNoteId(note.id);
    previewNote(track.id, note.pitch, note.velocity);

    const isResize = Boolean((e.target as HTMLElement).dataset.noteResize);
    const startX = e.clientX;
    const startY = e.clientY;
    const origRow = pitches.indexOf(note.pitch);
    let lastPreviewPitch = note.pitch;
    let moved = false;

    const computePreview = (ev: MouseEvent): DragPreview => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (isResize) {
        const nextLen = Math.max(
          snapBeats,
          Math.round((note.lengthBeats + dx / beatWidth) / snapBeats) * snapBeats
        );
        return {
          noteId: note.id,
          pitch: note.pitch,
          startBeat: note.startBeat,
          lengthBeats: nextLen,
        };
      } else {
        const nextBeat = Math.max(
          0,
          Math.round((note.startBeat + dx / beatWidth) / snapBeats) * snapBeats
        );
        const rowDelta = Math.round(dy / ROW_HEIGHT);
        const nextRow = Math.max(0, Math.min(pitches.length - 1, (origRow >= 0 ? origRow : 0) + rowDelta));
        const nextPitch = pitches[nextRow];
        return {
          noteId: note.id,
          pitch: nextPitch,
          startBeat: nextBeat,
          lengthBeats: note.lengthBeats,
        };
      }
    };

    const onMove = (ev: MouseEvent) => {
      if (Math.abs(ev.clientX - startX) > 3 || Math.abs(ev.clientY - startY) > 3) {
        moved = true;
      }
      if (!moved) return;
      const prev = computePreview(ev);
      if (prev.pitch !== lastPreviewPitch) {
        lastPreviewPitch = prev.pitch;
        previewNote(track.id, prev.pitch, note.velocity);
      }
      setDragPreview(prev);
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setDragPreview(null);
      if (!moved) return;

      const final = computePreview(ev);
      if (isResize) {
        if (Math.abs(final.lengthBeats - note.lengthBeats) >= 0.005) {
          updateNote(clip.id, note.id, { lengthBeats: final.lengthBeats });
        }
      } else {
        if (Math.abs(final.startBeat - note.startBeat) >= 0.005 || final.pitch !== note.pitch) {
          updateNote(clip.id, note.id, { startBeat: final.startBeat, pitch: final.pitch });
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleVelocityPointerDown = (note: MidiNote, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const lane = e.currentTarget.parentElement;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    setSelectedNoteId(note.id);

    const calcVel = (clientY: number) => {
      const norm = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      return Math.max(12, Math.min(127, Math.round(norm * 127)));
    };

    let latest = calcVel(e.clientY);
    setVelDrafts((prev) => ({ ...prev, [note.id]: latest }));

    const onMove = (ev: PointerEvent) => {
      latest = calcVel(ev.clientY);
      setVelDrafts((prev) => ({ ...prev, [note.id]: latest }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setVelDrafts((prev) => {
        const next = { ...prev };
        delete next[note.id];
        return next;
      });
      if (latest !== note.velocity) {
        updateNote(clip.id, note.id, { velocity: latest });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleRulerSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localBeat = Math.max(0, Math.round(((e.clientX - rect.left) / beatWidth) / snapBeats) * snapBeats);
    seekBeat(clip.startBeat + localBeat);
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
          <span className="text-[10px] font-mono text-studio-muted bg-studio-panel px-1.5 py-0.5 rounded shrink-0">
            {notes.length} notes
          </span>

          {selectedNote && (
            <span className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 rounded">
              <span>{isDrumTrack ? DRUM_PITCH_LABELS[selectedNote.pitch] || selectedNote.pitch : midiPitchToName(selectedNote.pitch)}</span>
              <span className="text-studio-dim">·</span>
              <span>B{(selectedNote.startBeat + 1).toFixed(2)}</span>
              <span className="text-studio-dim">·</span>
              <span>Vel {velDrafts[selectedNote.id] ?? selectedNote.velocity}</span>
            </span>
          )}

          {clipDiff && showDiffOverlay && (
            <div className="hidden 2xl:flex items-center gap-1.5 text-[10px] font-mono ml-1">
              <span className="flex items-center gap-1 text-emerald-300">
                <span className="w-2 h-2 rounded-sm bg-emerald-500" /> +AI
              </span>
              <span className="flex items-center gap-1 text-violet-300">
                <span className="w-2 h-2 rounded-sm bg-violet-500" /> ~Mod
              </span>
              <span className="flex items-center gap-1 text-rose-300">
                <span className="w-2 h-2 rounded-sm border border-dashed border-rose-400 bg-rose-500/20" /> -Del
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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

          {/* Piano Roll Horizontal Zoom */}
          <div className="flex items-center gap-0.5 bg-studio-panel border border-studio-border rounded px-1 py-0.5 text-studio-muted">
            <button
              onClick={() => setBeatWidth((w) => Math.max(36, w - 12))}
              className="p-0.5 hover:text-studio-text"
              title="Zoom out piano roll"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              onClick={() => setBeatWidth((w) => Math.min(160, w + 12))}
              className="p-0.5 hover:text-studio-text"
              title="Zoom in piano roll"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
          </div>

          {selectedNoteId && (
            <button
              onClick={() => {
                deleteNotes(clip.id, [selectedNoteId]);
                setSelectedNoteId(null);
              }}
              className="p-1 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
              title="Delete selected note (Del)"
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

      {/* Main Grid + Keyboard + Sticky Top Bar Ruler */}
      <div
        ref={gridScrollRef}
        onScroll={(e) => {
          if (velScrollRef.current) {
            velScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }
        }}
        className="flex-1 overflow-auto relative"
      >
        <div style={{ width: `${KEY_WIDTH + totalWidth}px` }}>
          {/* Sticky Bar/Beat Ruler */}
          <div className="sticky top-0 z-30 flex h-6 bg-studio-surface border-b border-studio-border">
            <div
              style={{ width: `${KEY_WIDTH}px` }}
              className="sticky left-0 z-40 shrink-0 bg-studio-surface border-r border-studio-border px-2 flex items-center text-[9px] font-mono text-studio-dim"
            >
              {isDrumTrack ? 'DRUM PAD' : 'PITCH'}
            </div>
            <div
              onClick={handleRulerSeek}
              style={{ width: `${totalWidth}px` }}
              className="relative h-full cursor-pointer"
              title="Click to seek playhead inside clip"
            >
              {Array.from({ length: Math.ceil(clip.lengthBeats) }).map((_, beatIdx) => {
                const isBar = beatIdx % bpb === 0;
                const absBar = Math.floor((clip.startBeat + beatIdx) / bpb) + 1;
                const beatInBar = ((clip.startBeat + beatIdx) % bpb) + 1;
                return (
                  <div
                    key={beatIdx}
                    style={{ left: `${beatIdx * beatWidth}px`, width: `${beatWidth}px` }}
                    className={`absolute top-0 bottom-0 border-l pl-1 flex items-center text-[9px] font-mono ${
                      isBar
                        ? 'border-studio-borderLight text-amber-300/90 font-semibold'
                        : 'border-studio-border/50 text-studio-dim'
                    }`}
                  >
                    {isBar ? `Bar ${absBar}` : `${absBar}.${beatInBar}`}
                  </div>
                );
              })}
              {relativePlayhead >= 0 && relativePlayhead <= clip.lengthBeats && (
                <div
                  style={{ left: `${relativePlayhead * beatWidth}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-400"
                />
              )}
            </div>
          </div>

          <div className="flex" style={{ minHeight: `${totalHeight}px` }}>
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
              onClick={() => setSelectedNoteId(null)}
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
                          ? 'bg-cyan-500/[0.035]'
                          : 'bg-transparent'
                    }`}
                  />
                );
              })}

              {/* Vertical Beat & Sub-beat Grid Lines */}
              {Array.from({ length: Math.ceil(clip.lengthBeats * 4) }).map((_, stepIdx) => {
                const beat = stepIdx * 0.25;
                const isBar = stepIdx % (bpb * 4) === 0;
                const isBeat = stepIdx % 4 === 0;
                return (
                  <div
                    key={stepIdx}
                    style={{ left: `${beat * beatWidth}px` }}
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
                      left: `${rn.startBeat * beatWidth}px`,
                      top: `${rowIdx * ROW_HEIGHT + 2}px`,
                      width: `${Math.max(10, rn.lengthBeats * beatWidth - 1)}px`,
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
                      left: `${bn.startBeat * beatWidth}px`,
                      top: `${rowIdx * ROW_HEIGHT + 2}px`,
                      width: `${Math.max(10, bn.lengthBeats * beatWidth - 1)}px`,
                      height: `${ROW_HEIGHT - 4}px`,
                    }}
                    className="absolute rounded-sm border border-dotted border-amber-300/70 bg-amber-400/10 pointer-events-none z-10"
                  />
                );
              })}

              {/* Actual Active MIDI Notes (with live 60fps drag/resize preview!) */}
              {notes.map((n) => {
                const isDragging = dragPreview?.noteId === n.id;
                const displayPitch = isDragging ? dragPreview.pitch : n.pitch;
                const displayStart = isDragging ? dragPreview.startBeat : n.startBeat;
                const displayLen = isDragging ? dragPreview.lengthBeats : n.lengthBeats;
                const displayVel = velDrafts[n.id] ?? n.velocity;

                const rowIdx = pitches.indexOf(displayPitch);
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
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      left: `${displayStart * beatWidth}px`,
                      top: `${rowIdx * ROW_HEIGHT + 1.5}px`,
                      width: `${Math.max(12, displayLen * beatWidth - 1)}px`,
                      height: `${ROW_HEIGHT - 3}px`,
                      backgroundColor: bgColor,
                      opacity: 0.6 + (displayVel / 127) * 0.4,
                    }}
                    title={`${midiPitchToName(displayPitch)} | Beat ${displayStart.toFixed(2)} | Len ${displayLen.toFixed(2)} | Vel ${displayVel} (Right-click to delete)`}
                    className={`absolute rounded-[3px] border cursor-grab active:cursor-grabbing flex items-center justify-between px-1 overflow-hidden ${
                      isDragging
                        ? 'border-amber-200 ring-2 ring-amber-400/80 shadow-xl z-30'
                        : isSelected
                          ? 'border-white ring-1 ring-white shadow-md z-20'
                          : isAdded
                            ? 'border-emerald-200 shadow-[0_0_8px_rgba(16,185,129,0.65)] z-10'
                            : 'border-black/40 z-10'
                    }`}
                  >
                    <span className="text-[9px] font-mono font-bold text-studio-bg truncate pointer-events-none">
                      {!isDrumTrack && displayLen * beatWidth > 26 ? midiPitchToName(displayPitch) : ''}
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
                  style={{ left: `${relativePlayhead * beatWidth}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-400 z-30"
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Synced Interactive Velocity Strip Footer */}
      <div className="h-16 shrink-0 bg-studio-surface border-t border-studio-border flex items-stretch">
        <div
          style={{ width: `${KEY_WIDTH}px` }}
          className="shrink-0 border-r border-studio-border px-2 flex flex-col justify-center text-[10px] font-mono text-studio-dim"
        >
          <span className="text-studio-muted font-semibold">VELOCITY</span>
          <span className="text-[9px]">Drag bars</span>
        </div>
        <div
          ref={velScrollRef}
          onScroll={(e) => {
            if (gridScrollRef.current && Math.abs(gridScrollRef.current.scrollLeft - e.currentTarget.scrollLeft) > 1) {
              gridScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
          className="flex-1 overflow-x-hidden overflow-y-hidden"
        >
          <div style={{ width: `${totalWidth}px` }} className="relative h-full bg-studio-bg/60">
            {/* Horizontal 50% / 100% velocity guides */}
            <div className="absolute left-0 right-0 top-1/2 border-t border-studio-border/30 pointer-events-none" />
            {notes.map((n) => {
              const vel = velDrafts[n.id] ?? n.velocity;
              const pct = Math.round((vel / 127) * 100);
              const isSelected = n.id === selectedNoteId;
              return (
                <div
                  key={`vel_${n.id}`}
                  onPointerDown={(e) => handleVelocityPointerDown(n, e)}
                  style={{
                    left: `${n.startBeat * beatWidth}px`,
                    width: '12px',
                  }}
                  title={`Velocity ${vel} — Drag up/down to sculpt`}
                  className="absolute top-0 bottom-0 flex items-end justify-center cursor-ns-resize group touch-none"
                >
                  <div
                    style={{
                      height: `${Math.max(10, pct)}%`,
                      backgroundColor: isSelected ? '#fbbf24' : track.color,
                    }}
                    className={`w-2 rounded-t-sm transition-opacity ${
                      isSelected ? 'opacity-100 ring-1 ring-white/60' : 'opacity-75 group-hover:opacity-100'
                    }`}
                  />
                </div>
              );
            })}
            {relativePlayhead >= 0 && relativePlayhead <= clip.lengthBeats && (
              <div
                style={{ left: `${relativePlayhead * beatWidth}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-400/70"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
