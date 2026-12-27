import React, { useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Scissors,
  Copy,
  ZoomIn,
  ZoomOut,
  Flag,
  Music,
  Drum,
  AudioWaveform,
  Sparkles,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { Clip, INSTRUMENT_PRESETS, Track } from '../types';

const TRACK_HEADER_WIDTH = 236;
const TRACK_HEIGHT = 74;

const ClipBlock: React.FC<{
  clip: Clip;
  track: Track;
  pxPerBeat: number;
  selected: boolean;
  diffBadge?: 'added' | 'modified' | null;
  onSelect: () => void;
  onMove: (newStartBeat: number) => void;
  onResize: (newLengthBeats: number) => void;
}> = ({ clip, track, pxPerBeat, selected, diffBadge, onSelect, onMove, onResize }) => {
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [resizeDeltaPx, setResizeDeltaPx] = useState(0);

  const leftPx = Math.max(0, clip.startBeat * pxPerBeat + dragOffsetPx);
  const widthPx = Math.max(24, clip.lengthBeats * pxPerBeat + resizeDeltaPx);

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).dataset.resizeHandle) return;
    e.stopPropagation();
    onSelect();
    const startX = e.clientX;
    let moved = false;

    const onMouseMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 3) moved = true;
      setDragOffsetPx(dx);
    };
    const onMouseUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      const dx = ev.clientX - startX;
      setDragOffsetPx(0);
      if (moved) {
        const deltaBeats = dx / pxPerBeat;
        const snapped = Math.max(0, Math.round((clip.startBeat + deltaBeats) * 4) / 4);
        if (Math.abs(snapped - clip.startBeat) >= 0.01) {
          onMove(snapped);
        }
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResizeDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    const startX = e.clientX;
    const onMouseMove = (ev: MouseEvent) => setResizeDeltaPx(ev.clientX - startX);
    const onMouseUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      const dx = ev.clientX - startX;
      setResizeDeltaPx(0);
      const nextLen = Math.max(0.5, Math.round((clip.lengthBeats + dx / pxPerBeat) * 4) / 4);
      if (Math.abs(nextLen - clip.lengthBeats) >= 0.01) {
        onResize(nextLen);
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // Compute pitch range for mini MIDI preview inside the clip block
  const noteBounds = useMemo(() => {
    const notes = clip.notes || [];
    if (notes.length === 0) return { min: 48, max: 72 };
    let min = 127;
    let max = 0;
    for (const n of notes) {
      if (n.pitch < min) min = n.pitch;
      if (n.pitch > max) max = n.pitch;
    }
    return { min: Math.max(0, min - 2), max: Math.min(127, Math.max(min + 8, max + 2)) };
  }, [clip.notes]);

  return (
    <div
      onMouseDown={handleMouseDown}
      style={{
        left: `${leftPx}px`,
        width: `${widthPx}px`,
        backgroundColor: `${track.color}22`,
        borderColor: selected
          ? '#fbbf24'
          : diffBadge === 'added'
            ? '#10b981'
            : diffBadge === 'modified'
              ? '#a855f7'
              : `${track.color}88`,
      }}
      className={`absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden cursor-grab active:cursor-grabbing select-none group transition-shadow ${
        selected ? 'ring-2 ring-amber-400/50 shadow-lg z-10' : 'hover:brightness-110'
      } ${clip.muted ? 'opacity-40' : ''}`}
    >
      {/* Clip Header Bar */}
      <div
        style={{ backgroundColor: `${track.color}55` }}
        className="h-5 px-1.5 flex items-center justify-between gap-1 text-[10px] font-semibold text-white truncate"
      >
        <span className="truncate">{clip.name}</span>
        {diffBadge && (
          <span
            className={`px-1 rounded text-[9px] uppercase font-mono shrink-0 ${
              diffBadge === 'added'
                ? 'bg-emerald-500 text-studio-bg'
                : 'bg-violet-500 text-white'
            }`}
          >
            {diffBadge === 'added' ? '+AI' : '~AI'}
          </span>
        )}
      </div>

      {/* Clip Content Preview (MIDI Piano Miniature OR Audio Waveform Peaks) */}
      <div className="relative h-[calc(100%-20px)] w-full px-0.5 py-0.5">
        {clip.type === 'midi' && clip.notes && clip.notes.length > 0 && (
          <svg
            viewBox={`0 0 ${Math.max(1, clip.lengthBeats * 10)} 40`}
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            {clip.notes.map((n) => {
              const normY = 1 - (n.pitch - noteBounds.min) / Math.max(1, noteBounds.max - noteBounds.min);
              return (
                <rect
                  key={n.id}
                  x={n.startBeat * 10}
                  y={Math.max(1, normY * 36)}
                  width={Math.max(1.5, n.lengthBeats * 10)}
                  height={2.6}
                  rx={0.8}
                  fill={track.color}
                  fillOpacity={0.55 + (n.velocity / 127) * 0.45}
                />
              );
            })}
          </svg>
        )}

        {clip.type === 'audio' && clip.peaks && clip.peaks.length > 0 && (
          <svg
            viewBox={`0 0 ${clip.peaks.length} 40`}
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            {clip.peaks.map((amp, idx) => {
              const h = Math.max(1.5, amp * 36);
              return (
                <rect
                  key={idx}
                  x={idx}
                  y={(40 - h) / 2}
                  width={0.8}
                  height={h}
                  fill={track.color}
                  fillOpacity={0.82}
                />
              );
            })}
          </svg>
        )}
      </div>

      {/* Right-edge resize handle */}
      <div
        data-resize-handle="true"
        onMouseDown={handleResizeDown}
        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-400/50"
      />
    </div>
  );
};

export const ArrangementView: React.FC = () => {
  const {
    session,
    history,
    activeReviewTxId,
    showDiffOverlay,
    selectedTrackId,
    selectedClipId,
    playheadBeat,
    pixelsPerBeat,
    selectTrack,
    selectClip,
    setPixelsPerBeat,
    seekBeat,
    setLoop,
    addTrack,
    updateTrack,
    deleteTrack,
    addMidiClip,
    generateAudioClip,
    updateClip,
    splitClipAtPlayhead,
    duplicateClip,
    deleteClip,
    addMarker,
  } = useStudioStore();

  const [newTrackModal, setNewTrackModal] = useState(false);
  const [newTrackName, setNewTrackName] = useState('Synth Lead');
  const [newTrackType, setNewTrackType] = useState<'midi' | 'drums' | 'audio'>('midi');
  const [newTrackPreset, setNewTrackPreset] = useState('pluck_lead');

  const activeTx = useMemo(
    () => history.find((h) => h.id === activeReviewTxId) || null,
    [history, activeReviewTxId]
  );

  const diffClipMap = useMemo(() => {
    const map = new Map<string, 'added' | 'modified'>();
    if (!activeTx || !showDiffOverlay) return map;
    for (const c of activeTx.diff.clipsAdded) map.set(c.clipId, 'added');
    for (const c of activeTx.diff.clipsModified) map.set(c.clipId, 'modified');
    return map;
  }, [activeTx, showDiffOverlay]);

  const diffTrackAddedSet = useMemo(() => {
    const set = new Set<string>();
    if (!activeTx || !showDiffOverlay) return set;
    for (const t of activeTx.diff.tracksAdded) set.add(t.trackId);
    return set;
  }, [activeTx, showDiffOverlay]);

  if (!session) return null;

  const totalBeats = Math.max(32, session.lengthBeats + 8);
  const totalBars = Math.ceil(totalBeats / session.timeSigNumerator);
  const timelineWidth = totalBeats * pixelsPerBeat;

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const beat = Math.max(0, Math.round((x / pixelsPerBeat) * 4) / 4);
    seekBeat(beat);
  };

  const handleAddTrackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await addTrack(newTrackName.trim() || 'New Track', newTrackType, newTrackPreset);
    setNewTrackModal(false);
  };

  const handleLaneDoubleClick = (track: Track, e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const beat = Math.max(0, Math.floor((e.clientX - rect.left) / pixelsPerBeat / 4) * 4);
    if (track.type === 'audio') {
      generateAudioClip(track.id, 'ambient_stem', beat, 4);
    } else {
      addMidiClip(track.id, `${track.name} Clip`, beat, 8);
    }
  };

  return (
    <section className="flex-1 flex flex-col min-h-0 bg-studio-bg relative">
      {/* Arrangement Sub-toolbar */}
      <div className="h-9 shrink-0 bg-studio-surface/90 border-b border-studio-border px-3 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setNewTrackModal(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-medium transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Track</span>
          </button>

          <button
            onClick={() => {
              const name = window.prompt('Section marker name (e.g. Chorus, Drop, Bridge):', 'Chorus');
              if (name) addMarker(name, Math.round(playheadBeat * 4) / 4);
            }}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-muted hover:text-studio-text transition"
          >
            <Flag className="w-3 h-3 text-amber-400" />
            <span>Marker</span>
          </button>

          <div className="h-4 w-px bg-studio-border mx-1" />

          {selectedClipId && (
            <>
              <button
                onClick={() => splitClipAtPlayhead(selectedClipId)}
                title="Split selected clip at Playhead"
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-text transition"
              >
                <Scissors className="w-3 h-3 text-cyan-400" />
                <span>Split</span>
              </button>
              <button
                onClick={() => duplicateClip(selectedClipId)}
                title="Duplicate selected clip"
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-text transition"
              >
                <Copy className="w-3 h-3 text-studio-muted" />
                <span>Duplicate</span>
              </button>
              <button
                onClick={() => deleteClip(selectedClipId)}
                title="Delete selected clip"
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-studio-panel hover:bg-rose-500/20 border border-studio-border hover:border-rose-500/40 text-studio-muted hover:text-rose-300 transition"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 text-studio-muted">
          <span className="text-[11px] hidden md:inline">
            Double-click any lane to create a clip · Drag clips to move/resize
          </span>
          <div className="flex items-center gap-1 bg-studio-panel border border-studio-border rounded-md px-1 py-0.5">
            <button
              onClick={() => setPixelsPerBeat(pixelsPerBeat - 10)}
              className="p-0.5 hover:text-studio-text"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono w-8 text-center">{pixelsPerBeat}px</span>
            <button
              onClick={() => setPixelsPerBeat(pixelsPerBeat + 10)}
              className="p-0.5 hover:text-studio-text"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Track + Timeline Matrix */}
      <div className="flex-1 overflow-auto relative">
        <div style={{ minWidth: `${TRACK_HEADER_WIDTH + timelineWidth}px` }} className="relative">
          {/* Sticky Ruler Row */}
          <div className="sticky top-0 z-20 flex h-10 bg-studio-surface border-b border-studio-border">
            <div
              style={{ width: `${TRACK_HEADER_WIDTH}px` }}
              className="shrink-0 sticky left-0 z-30 bg-studio-surface border-r border-studio-border px-3 flex items-center justify-between text-[11px] text-studio-muted font-medium"
            >
              <span>TRACKS ({session.tracks.length})</span>
              <span className="font-mono text-[10px] text-amber-400/90">
                LOOP {session.loopStartBeat / 4 + 1}–{Math.ceil(session.loopEndBeat / 4)}
              </span>
            </div>

            <div
              onClick={handleRulerClick}
              style={{ width: `${timelineWidth}px` }}
              className="relative h-full cursor-pointer select-none overflow-hidden"
            >
              {/* Loop Region Bracket */}
              {session.loopEnabled && (
                <div
                  style={{
                    left: `${session.loopStartBeat * pixelsPerBeat}px`,
                    width: `${(session.loopEndBeat - session.loopStartBeat) * pixelsPerBeat}px`,
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setLoop(true, 0, Math.max(16, session.lengthBeats));
                  }}
                  title="Loop Region (double-click to fit full session)"
                  className="absolute top-0 h-3 bg-amber-500/35 border-b-2 border-amber-400"
                />
              )}

              {/* Bar & Beat Ticks */}
              {Array.from({ length: totalBars }).map((_, barIdx) => {
                const x = barIdx * session.timeSigNumerator * pixelsPerBeat;
                return (
                  <div
                    key={barIdx}
                    style={{ left: `${x}px`, width: `${session.timeSigNumerator * pixelsPerBeat}px` }}
                    className="absolute top-0 bottom-0 border-l border-studio-borderLight/80 pl-1.5 pt-3 text-[10px] font-mono text-studio-muted"
                  >
                    {barIdx + 1}
                  </div>
                );
              })}

              {/* Section Markers */}
              {session.markers.map((m) => (
                <div
                  key={m.id}
                  style={{ left: `${m.beat * pixelsPerBeat}px` }}
                  className="absolute top-0.5 flex items-center gap-1 px-1.5 py-0.5 rounded bg-studio-elevated/95 border border-amber-500/40 text-[9px] font-semibold text-amber-300 shadow pointer-events-none"
                >
                  <Flag className="w-2.5 h-2.5" />
                  <span>{m.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Track Rows */}
          {session.tracks.length === 0 ? (
            <div className="p-12 text-center text-studio-muted text-sm">
              No tracks yet. Click <span className="text-amber-400 font-medium">+ Add Track</span> or ask the{' '}
              <span className="text-violet-400 font-medium">AI Co-Producer</span> on the right to sketch an idea!
            </div>
          ) : (
            session.tracks.map((track) => {
              const isSelected = track.id === selectedTrackId;
              const isAiNewTrack = diffTrackAddedSet.has(track.id);
              const TrackIcon =
                track.type === 'drums' ? Drum : track.type === 'audio' ? AudioWaveform : Music;

              return (
                <div
                  key={track.id}
                  style={{ height: `${TRACK_HEIGHT}px` }}
                  className={`flex border-b border-studio-border/80 ${
                    isSelected ? 'bg-studio-panel/45' : 'bg-studio-bg'
                  }`}
                >
                  {/* Sticky Track Header */}
                  <div
                    onClick={() => selectTrack(track.id)}
                    style={{ width: `${TRACK_HEADER_WIDTH}px` }}
                    className={`shrink-0 sticky left-0 z-10 border-r border-studio-border px-2.5 py-1.5 flex flex-col justify-between cursor-pointer transition ${
                      isSelected ? 'bg-studio-elevated' : 'bg-studio-surface hover:bg-studio-panel'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          style={{ backgroundColor: track.color }}
                          className="w-2 h-6 rounded-full shrink-0"
                        />
                        <TrackIcon className="w-3.5 h-3.5 text-studio-muted shrink-0" />
                        <span className="text-xs font-semibold text-studio-text truncate">{track.name}</span>
                        {isAiNewTrack && (
                          <span className="px-1 py-0.2 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9px] font-mono flex items-center gap-0.5 shrink-0">
                            <Sparkles className="w-2.5 h-2.5" /> NEW
                          </span>
                        )}
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteTrack(track.id);
                        }}
                        title="Delete track"
                        className="text-studio-dim hover:text-rose-400 p-0.5 transition"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            updateTrack(track.id, { mute: !track.mute });
                          }}
                          className={`w-5 h-5 rounded text-[10px] font-bold border transition ${
                            track.mute
                              ? 'bg-rose-500 text-white border-rose-400'
                              : 'bg-studio-panel text-studio-muted border-studio-border hover:text-studio-text'
                          }`}
                        >
                          M
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            updateTrack(track.id, { solo: !track.solo });
                          }}
                          className={`w-5 h-5 rounded text-[10px] font-bold border transition ${
                            track.solo
                              ? 'bg-amber-400 text-studio-bg border-amber-300'
                              : 'bg-studio-panel text-studio-muted border-studio-border hover:text-studio-text'
                          }`}
                        >
                          S
                        </button>
                        <span className="text-[10px] font-mono text-studio-dim truncate max-w-[74px] ml-1">
                          {track.instrumentPreset.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="range"
                          min={-40}
                          max={6}
                          step={0.5}
                          value={track.volumeDb}
                          onChange={(e) => updateTrack(track.id, { volumeDb: Number(e.target.value) })}
                          className="studio-slider w-16"
                          title={`Volume: ${track.volumeDb.toFixed(1)} dB`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Timeline Clip Lane */}
                  <div
                    onDoubleClick={(e) => handleLaneDoubleClick(track, e)}
                    style={{
                      width: `${timelineWidth}px`,
                      backgroundImage: `linear-gradient(to right, rgba(52,62,84,0.35) 1px, transparent 1px), linear-gradient(to right, rgba(39,46,62,0.45) 1px, transparent 1px)`,
                      backgroundSize: `${session.timeSigNumerator * pixelsPerBeat}px 100%, ${pixelsPerBeat}px 100%`,
                    }}
                    className="relative h-full"
                  >
                    {track.clips.map((clip) => (
                      <ClipBlock
                        key={clip.id}
                        clip={clip}
                        track={track}
                        pxPerBeat={pixelsPerBeat}
                        selected={clip.id === selectedClipId}
                        diffBadge={diffClipMap.get(clip.id) || null}
                        onSelect={() => selectClip(clip.id, true)}
                        onMove={(newStart) => updateClip(clip.id, { startBeat: newStart })}
                        onResize={(newLen) => updateClip(clip.id, { lengthBeats: newLen })}
                      />
                    ))}
                  </div>
                </div>
              );
            })
          )}

          {/* Global Playhead Needle */}
          <div
            style={{ left: `${TRACK_HEADER_WIDTH + playheadBeat * pixelsPerBeat}px` }}
            className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)] z-30"
          >
            <div className="w-2.5 h-2.5 -ml-[4px] bg-amber-400 rotate-45 -mt-1" />
          </div>
        </div>
      </div>

      {/* Add Track Modal */}
      {newTrackModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddTrackSubmit}
            className="w-full max-w-md rounded-xl bg-studio-elevated border border-studio-borderLight shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-sm font-bold text-studio-text">Add Tracktion Engine Track</h3>

            <div className="space-y-1">
              <label className="text-xs text-studio-muted">Track Name</label>
              <input
                type="text"
                value={newTrackName}
                onChange={(e) => setNewTrackName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-studio-bg border border-studio-border text-sm text-studio-text outline-none focus:border-amber-400"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['midi', 'drums', 'audio'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setNewTrackType(t);
                    setNewTrackPreset(
                      t === 'drums' ? 'drum_kit_lofi' : t === 'audio' ? 'none' : 'rhodes'
                    );
                  }}
                  className={`py-2 rounded-lg text-xs font-semibold border capitalize transition ${
                    newTrackType === t
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-studio-panel border-studio-border text-studio-muted'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <label className="text-xs text-studio-muted">Instrument / Preset</label>
              <select
                value={newTrackPreset}
                onChange={(e) => setNewTrackPreset(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-studio-bg border border-studio-border text-xs text-studio-text outline-none"
              >
                {INSTRUMENT_PRESETS.filter((p) => p.type === newTrackType).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewTrackModal(false)}
                className="px-3 py-1.5 rounded-lg bg-studio-panel text-xs text-studio-muted hover:text-studio-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-studio-bg"
              >
                Create Track
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
