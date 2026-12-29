import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, DragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { AudioLines, Flag, Music2, Plus, Repeat } from 'lucide-react';
import { useStudioStore, useReviewTx } from '../../store/studioStore';
import { laneHeight, useSettings } from '../../store/settingsStore';
import { Clip, SessionState, Track } from '../../types';
import { clipChangeMap, touchedRange, trackChangeMap } from '../../lib/diff';
import { barRangeLabel, clamp, floorSnap, snapBeat } from '../../lib/format';
import { cx } from '../kit/Button';
import { dbToPos } from '../kit/Fader';
import { TrackHeader, AddTrackButton } from './TrackHeader';
import { ClipBlock } from './ClipBlock';

export const HEADER_W = 236;
const RULER_H = 46;
const MARKER_LANE = 20;

function arrangementSnap(ppb: number, bpb: number, free: boolean): number {
  if (free) return 0.25;
  if (ppb < 14) return bpb;
  if (ppb < 34) return 1;
  return 0.5;
}

export function Arrangement() {
  const session = useStudioStore((s) => s.session);
  const reviewTx = useReviewTx();
  const showDiff = useSettings((s) => s.showDiffOverlay);
  const ppb = useSettings((s) => s.pixelsPerBeat);
  const density = useSettings((s) => s.density);
  const follow = useSettings((s) => s.followPlayhead);
  const setSetting = useSettings((s) => s.set);
  const setFocusArea = useStudioStore((s) => s.setFocusArea);
  const upload = useStudioStore((s) => s.uploadAudioFile);
  const scroller = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(1200);
  const [viewH, setViewH] = useState(600);
  const zoomAnchor = useRef<{ beat: number; px: number } | null>(null);

  const laneH = laneHeight(density);
  const bpb = Math.max(1, session?.timeSigNumerator ?? 4);
  const contentBeats = session
    ? Math.max(session.lengthBeats, session.loopEndBeat, bpb * 16) + bpb * 8
    : bpb * 24;
  const laneW = Math.max(viewW - HEADER_W, contentBeats * ppb);
  const tracks = session?.tracks ?? [];
  const tracksH = tracks.length * laneH;
  const fillerH = Math.max(laneH, viewH - RULER_H - tracksH);

  const changes = useMemo(() => (showDiff ? clipChangeMap(reviewTx) : new Map()), [reviewTx, showDiff]);
  const trackChanges = useMemo(() => (showDiff ? trackChangeMap(reviewTx) : new Map()), [reviewTx, showDiff]);
  const reviewRange = useMemo(() => (showDiff ? touchedRange(reviewTx, session) : null), [reviewTx, session, showDiff]);
  // The bars the review card's A/B plays (passage renders), bar-aligned with lead-in and tail.
  const auditionRange = useMemo(() => {
    const a = showDiff ? reviewTx?.audition : null;
    return a && a.scope === 'passage' ? { start: a.startBeat, end: a.endBeat } : null;
  }, [reviewTx, showDiff]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewW(el.clientWidth);
      setViewH(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the beat under the cursor fixed while zooming
  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = scroller.current;
    if (!a || !el) return;
    el.scrollLeft = Math.max(0, a.beat * ppb - a.px);
    zoomAnchor.current = null;
  }, [ppb]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left - HEADER_W;
      const beat = (el.scrollLeft + Math.max(0, px)) / ppb;
      const next = clamp(ppb * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 6, 160);
      zoomAnchor.current = { beat, px: Math.max(0, px) };
      setSetting('pixelsPerBeat', Math.round(next * 10) / 10);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ppb, setSetting]);

  // Follow playhead without re-rendering the arrangement every frame
  useEffect(() => {
    if (!follow) return;
    return useStudioStore.subscribe((s, prev) => {
      if (!s.isPlaying || s.playheadBeat === prev.playheadBeat) return;
      const el = scroller.current;
      if (!el) return;
      const x = s.playheadBeat * ppb;
      const visible = el.clientWidth - HEADER_W;
      if (x < el.scrollLeft + 8 || x > el.scrollLeft + visible * 0.88) {
        el.scrollLeft = Math.max(0, x - visible * 0.12);
      }
    });
  }, [follow, ppb]);

  const onDropFiller = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const f = Array.from(e.dataTransfer.files).find((x) => /\.(wav|aiff?)$/i.test(x.name));
    if (!f) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const beat = floorSnap(Math.max(0, (e.clientX - rect.left) / ppb), bpb);
    void upload(f, undefined, beat);
  };

  if (!session) return <div className="flex-1 bg-sunken" />;

  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-auto bg-sunken"
      onPointerDownCapture={() => setFocusArea('arrangement')}
    >
      <div className="relative" style={{ width: HEADER_W + laneW, minHeight: '100%' }}>
        {/* Ruler row */}
        <div className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
          <div
            className="sticky left-0 z-30 flex shrink-0 items-end justify-between border-b border-r border-line bg-surface px-3 pb-2"
            style={{ width: HEADER_W }}
          >
            <div>
              <div className="label">Tracks</div>
              <div className="text-2xs text-faint">
                {tracks.length} · {barRangeLabel(0, session.lengthBeats, bpb).replace('bars', 'bars')}
              </div>
            </div>
            <AddTrackButton />
          </div>
          <Ruler session={session} ppb={ppb} width={laneW} reviewRange={reviewRange} auditionRange={auditionRange} />
        </div>

        {/* Tracks */}
        {tracks.map((t) => (
          <div key={t.id} className="flex" style={{ height: laneH }}>
            <div className="sticky left-0 z-10 shrink-0" style={{ width: HEADER_W }}>
              <TrackHeader track={t} height={laneH} change={trackChanges.get(t.id)} />
            </div>
            <TrackLane
              track={t}
              session={session}
              ppb={ppb}
              width={laneW}
              height={laneH}
              changes={changes}
              reviewRange={reviewRange}
              auditionRange={auditionRange}
            />
          </div>
        ))}

        {/* Filler with grid, accepts drops to create new audio tracks */}
        <div className="flex" style={{ height: fillerH }}>
          <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-bg" style={{ width: HEADER_W }}>
            {tracks.length === 0 && (
              <div className="p-4 text-sm text-subtle">
                Empty session. Add a track, drop a WAV here, or ask your agent to sketch something.
              </div>
            )}
          </div>
          <div
            className="relative"
            style={{ width: laneW, ...gridStyle(ppb, bpb, 0.5) }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDropFiller}
          >
            {tracks.length > 0 && fillerH > 140 && (
              <div className="pointer-events-none sticky left-0 flex h-full items-center justify-center" style={{ width: Math.min(laneW, viewW - HEADER_W) }}>
                <div className="text-center text-xs leading-5 text-faint/80">
                  <div className="text-sm text-subtle/80">Drag across a track to mark a spot for your agent</div>
                  Record or drop audio to add a sample · your agent does the rest
                </div>
              </div>
            )}
          </div>
        </div>

        <PlayheadLine ppb={ppb} top={RULER_H} />
      </div>
    </div>
  );
}

export function gridStyle(ppb: number, bpb: number, strength = 1): React.CSSProperties {
  const bar = ppb * bpb;
  const showBeats = ppb >= 10;
  const layers = [
    `linear-gradient(to right, rgb(var(--grid-beat) / ${0.085 * strength}) 1px, transparent 1px)`,
    showBeats ? `linear-gradient(to right, rgb(var(--grid-beat) / ${0.032 * strength}) 1px, transparent 1px)` : null,
    `linear-gradient(to right, rgb(var(--grid-beat) / 0.014) 50%, transparent 50%)`,
  ].filter(Boolean) as string[];
  const sizes = [`${bar}px 100%`, showBeats ? `${ppb}px 100%` : null, `${bar * 8}px 100%`].filter(Boolean) as string[];
  return { backgroundImage: layers.join(','), backgroundSize: sizes.join(',') };
}

const PlayheadLine = memo(function PlayheadLine({ ppb, top }: { ppb: number; top: number }) {
  const beat = useStudioStore((s) => s.playheadBeat);
  const playing = useStudioStore((s) => s.isPlaying);
  return (
    <div
      className="pointer-events-none absolute bottom-0 z-[6] w-px"
      style={{
        top,
        left: HEADER_W + beat * ppb,
        background: 'rgb(var(--brand))',
        boxShadow: playing ? '0 0 10px 1px rgb(var(--brand) / 0.55)' : 'none',
      }}
    />
  );
});

interface LaneProps {
  track: Track;
  session: SessionState;
  ppb: number;
  width: number;
  height: number;
  changes: Map<string, 'added' | 'modified'>;
  reviewRange: { start: number; end: number } | null;
  auditionRange: { start: number; end: number } | null;
}

const TrackLane = memo(function TrackLane({ track, session, ppb, width, height, changes, reviewRange, auditionRange }: LaneProps) {
  const selectedTrackId = useStudioStore((s) => s.selectedTrackId);
  const addMidiClip = useStudioStore((s) => s.addMidiClip);
  const upload = useStudioStore((s) => s.uploadAudioFile);
  const selectTrack = useStudioStore((s) => s.selectTrack);
  const selectClip = useStudioStore((s) => s.selectClip);
  const openMenu = useStudioStore((s) => s.openContextMenu);
  const [dragOver, setDragOver] = useState(false);
  const setMark = useStudioStore((s) => s.setMark);
  const mark = useStudioStore((s) => s.mark);
  const cues = useStudioStore((s) => s.cues);
  const markDrag = useRef<{ anchor: number; snap: number; moved: boolean; x: number } | null>(null);
  const bpb = Math.max(1, session.timeSigNumerator);
  const file = useRef<HTMLInputElement>(null);
  const pendingBeat = useRef(0);

  const beatAt = (e: { clientX: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, (e.clientX - r.left) / ppb);
  };

  const isBus = track.type === 'bus';
  const createAt = (beat: number) => {
    const start = floorSnap(beat, bpb);
    if (isBus) return;  // buses hold no clips; they return other tracks' sends
    if (track.type === 'audio') {
      pendingBeat.current = start;
      file.current?.click();
    } else {
      const n = track.clips.length + 1;
      void addMidiClip(track.id, `${track.name} ${n}`, start, bpb * 2);
    }
  };

  const onDouble = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    createAt(beatAt(e));
  };

  const onContext = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    const beat = beatAt(e);
    openMenu(e.clientX, e.clientY, [
      {
        label: isBus ? 'Bus tracks hold no clips' : track.type === 'audio' ? 'Import audio here…' : 'New MIDI clip here',
        icon: track.type === 'audio' ? <AudioLines size={13} /> : <Music2 size={13} />,
        disabled: isBus,
        onSelect: () => createAt(beat),
      },
      {
        label: 'New clip at playhead',
        disabled: track.type === 'audio' || isBus,
        icon: <Plus size={13} />,
        onSelect: () =>
          void addMidiClip(
            track.id,
            `${track.name} ${track.clips.length + 1}`,
            floorSnap(useStudioStore.getState().playheadBeat, bpb),
            bpb * 2
          ),
      },
    ]);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const f = Array.from(e.dataTransfer.files).find((x) => /\.(wav|aiff?)$/i.test(x.name));
    if (!f) return;
    const beat = floorSnap(beatAt(e), bpb);
    // Dropping on a bus imports to a new audio track instead.
    void upload(f, track.type === 'audio' ? track.id : undefined, beat);
  };

  const selected = selectedTrackId === track.id;
  const loopOn = session.loopEnabled;

  return (
    <div
      className={cx('relative border-b border-line/70', selected ? 'bg-fg/[0.022]' : '', dragOver && 'bg-brand/[0.06]')}
      style={{ width, height, ...gridStyle(ppb, bpb) }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget || e.button !== 0) return;
        selectTrack(track.id);
        selectClip(null);
        const lane = e.currentTarget;
        lane.setPointerCapture(e.pointerId);
        const snap = e.altKey ? 0.25 : ppb < 14 ? bpb : 1;
        const anchor = floorSnap(beatAt(e), snap);
        markDrag.current = { anchor, snap, moved: false, x: e.clientX };
      }}
      onPointerMove={(e) => {
        const d = markDrag.current;
        if (!d) return;
        if (!d.moved && Math.abs(e.clientX - d.x) < 4) return;
        d.moved = true;
        const b = snapBeat(beatAt(e), d.snap);
        setMark({ trackId: track.id, start: Math.min(d.anchor, b), end: Math.max(d.anchor + (b === d.anchor ? d.snap : 0), b) });
      }}
      onPointerUp={() => {
        const d = markDrag.current;
        markDrag.current = null;
        if (d && !d.moved) setMark(null);
      }}
      onDoubleClick={onDouble}
      onContextMenu={onContext}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      {isBus && (
        <div className="pointer-events-none sticky left-0 flex h-full w-fit items-center px-3 text-2xs text-faint">
          Return bus: hear it in the mix, fed by sends from other tracks
        </div>
      )}
      {loopOn && (
        <div
          className="pointer-events-none absolute inset-y-0 border-x border-brand/15 bg-brand/[0.035]"
          style={{ left: session.loopStartBeat * ppb, width: (session.loopEndBeat - session.loopStartBeat) * ppb }}
        />
      )}
      {auditionRange && (
        <div
          className="pointer-events-none absolute inset-y-0 border-x border-dashed border-agent/30"
          style={{ left: auditionRange.start * ppb, width: (auditionRange.end - auditionRange.start) * ppb }}
        />
      )}
      {reviewRange && (
        <div
          className="pointer-events-none absolute inset-y-0 bg-agent/[0.05]"
          style={{ left: reviewRange.start * ppb, width: (reviewRange.end - reviewRange.start) * ppb }}
        />
      )}
      {cues
        .filter((c) => c.status !== 'done' && (c.trackId === track.id || !c.trackId) && c.startBeat != null)
        .map((c) => (
          <div
            key={c.id}
            className="pointer-events-none absolute inset-y-0 z-[3] border-x border-dashed border-brand/50 bg-brand/[0.06]"
            style={{ left: (c.startBeat ?? 0) * ppb, width: Math.max(2, ((c.endBeat ?? (c.startBeat ?? 0) + 1) - (c.startBeat ?? 0)) * ppb) }}
            title={c.text}
          />
        ))}
      {mark && (mark.trackId === track.id || mark.trackId === null) && (
        <div
          className="pointer-events-none absolute inset-y-0 z-[4] border-x-2 border-fg/80 bg-fg/[0.1]"
          style={{ left: mark.start * ppb, width: (mark.end - mark.start) * ppb }}
        />
      )}
      {track.clips.map((c: Clip) => (
        <ClipBlock key={c.id} clip={c} track={track} ppb={ppb} height={height} bpb={bpb} change={changes.get(c.id)} snapFn={arrangementSnap} />
      ))}
      <AutomationOverlay track={track} ppb={ppb} width={width} height={height} />
      <input
        ref={file}
        type="file"
        accept="audio/wav,audio/x-wav,.wav,.aif,.aiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f, track.id, pendingBeat.current);
          e.target.value = '';
        }}
      />
    </div>
  );
});

/** Read-only automation curves written by the agent (volume, pan, sends, plugin parameters). */
function AutomationOverlay({ track, ppb, width, height }: { track: Track; ppb: number; width: number; height: number }) {
  const lanes = track.automation ?? [];
  if (!lanes.length) return null;
  const pad = 6;
  const y = (lane: NonNullable<Track['automation']>[number], v: number) => {
    const norm = lane.unit === 'dB' ? dbToPos(v) : (v - lane.min) / Math.max(1e-9, lane.max - lane.min);
    return pad + (1 - Math.min(1, Math.max(0, norm))) * (height - 2 * pad);
  };
  return (
    <svg className="pointer-events-none absolute inset-0 z-[3]" width={width} height={height}>
      {lanes.map((lane, i) => {
        if (!lane.points.length) return null;
        const pts = lane.points.map((p) => `${p.beat * ppb},${y(lane, p.value)}`);
        const first = lane.points[0], last = lane.points[lane.points.length - 1];
        const d = `M0,${y(lane, first.value)} L${pts.join(' L')} L${width},${y(lane, last.value)}`;
        const hue = i === 0 ? 'rgb(var(--agent))' : `rgb(var(--fg) / ${0.55 - i * 0.1})`;
        return (
          <g key={lane.target}>
            <path d={d} fill="none" stroke={hue} strokeWidth={1.5} strokeOpacity={0.8} />
            {lane.points.map((p, k) => (
              <circle key={k} cx={p.beat * ppb} cy={y(lane, p.value)} r={2.5} fill={hue} />
            ))}
            <text x={first.beat * ppb + 5} y={y(lane, first.value) - 4} fontSize={9} fill={hue}>
              {lane.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

interface RulerProps {
  session: SessionState;
  ppb: number;
  width: number;
  reviewRange: { start: number; end: number } | null;
  auditionRange: { start: number; end: number } | null;
}

function Ruler({ session, ppb, width, reviewRange, auditionRange }: RulerProps) {
  const seek = useStudioStore((s) => s.seek);
  const setLoop = useStudioStore((s) => s.setLoop);
  const openMenu = useStudioStore((s) => s.openContextMenu);
  const openPrompt = useStudioStore((s) => s.openPrompt);
  const addMarker = useStudioStore((s) => s.addMarker);
  const deleteMarker = useStudioStore((s) => s.deleteMarker);
  const bpb = Math.max(1, session.timeSigNumerator);
  const barW = ppb * bpb;
  const bars = Math.ceil(width / barW);
  const labelEvery = barW >= 40 ? 1 : barW >= 18 ? 2 : barW >= 9 ? 4 : 8;
  const [loopPreview, setLoopPreview] = useState<{ start: number; end: number } | null>(null);
  const loopDrag = useRef<{ mode: 'start' | 'end' | 'move' | 'new'; x: number; s: number; e: number; anchor: number } | null>(null);
  const scrub = useRef(false);

  useEffect(() => {
    if (!loopDrag.current) setLoopPreview(null);
  }, [session.loopStartBeat, session.loopEndBeat, session.loopEnabled]);

  const beatFromEvent = (e: { clientX: number }, el: Element) => (e.clientX - el.getBoundingClientRect().left) / ppb;
  const snapTo = (b: number, alt: boolean) => (alt ? snapBeat(b, 0.25) : snapBeat(b, ppb < 14 ? bpb : 1));

  const loopStart = loopPreview?.start ?? session.loopStartBeat;
  const loopEnd = loopPreview?.end ?? session.loopEndBeat;

  const promptMarker = (beat: number) =>
    openPrompt({
      title: 'Add marker',
      label: `Section name at ${barRangeLabel(beat, beat + 0.01, bpb)}`,
      initial: `Section ${session.markers.length + 1}`,
      confirm: 'Add marker',
      onSubmit: (name) => void addMarker(name || 'Section', beat),
    });

  const onLanePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lane = e.currentTarget;
    const b = clamp(beatFromEvent(e, lane), 0, width / ppb);
    const target = (e.target as HTMLElement).dataset.loop as 'start' | 'end' | 'move' | undefined;
    lane.setPointerCapture(e.pointerId);
    loopDrag.current = {
      mode: target ?? 'new',
      x: e.clientX,
      s: session.loopStartBeat,
      e: session.loopEndBeat,
      anchor: snapTo(b, e.altKey),
    };
  };
  const onLanePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = loopDrag.current;
    if (!d) return;
    const b = clamp(beatFromEvent(e, e.currentTarget), 0, width / ppb);
    const sb = snapTo(b, e.altKey);
    const delta = snapTo((e.clientX - d.x) / ppb, e.altKey);
    const min = e.altKey ? 0.25 : ppb < 14 ? bpb : 1;
    if (d.mode === 'start') setLoopPreview({ start: Math.min(sb, d.e - min), end: d.e });
    else if (d.mode === 'end') setLoopPreview({ start: d.s, end: Math.max(sb, d.s + min) });
    else if (d.mode === 'move') {
      const len = d.e - d.s;
      const s = Math.max(0, d.s + delta);
      setLoopPreview({ start: s, end: s + len });
    } else if (Math.abs(e.clientX - d.x) > 3) {
      setLoopPreview({ start: Math.min(d.anchor, sb), end: Math.max(d.anchor + (sb === d.anchor ? min : 0), sb) });
    }
  };
  const onLanePointerUp = () => {
    const d = loopDrag.current;
    loopDrag.current = null;
    if (!d) return;
    if (loopPreview && loopPreview.end - loopPreview.start > 0.2) {
      void setLoop(true, loopPreview.start, loopPreview.end);
    } else {
      setLoopPreview(null);
      if (d.mode === 'move') void setLoop(!session.loopEnabled, session.loopStartBeat, session.loopEndBeat);
    }
  };

  const onBarsPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrub.current = true;
    useStudioStore.setState({ playheadBeat: Math.max(0, snapBeat(beatFromEvent(e, e.currentTarget), e.altKey ? 0 : 0.25)) });
  };
  const onBarsPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrub.current) return;
    useStudioStore.setState({ playheadBeat: Math.max(0, snapBeat(beatFromEvent(e, e.currentTarget), e.altKey ? 0 : 0.25)) });
  };
  const onBarsPointerUp = () => {
    if (!scrub.current) return;
    scrub.current = false;
    seek(useStudioStore.getState().playheadBeat);
  };

  const onContext = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const b = snapTo(beatFromEvent(e, e.currentTarget), false);
    const barStart = floorSnap(b, bpb);
    openMenu(e.clientX, e.clientY, [
      { label: 'Add marker here…', icon: <Flag size={13} />, onSelect: () => promptMarker(b) },
      { separator: true },
      { label: 'Loop this bar', icon: <Repeat size={13} />, onSelect: () => void setLoop(true, barStart, barStart + bpb) },
      { label: 'Set loop start here', onSelect: () => void setLoop(true, Math.min(b, session.loopEndBeat - 0.25), session.loopEndBeat) },
      { label: 'Set loop end here', onSelect: () => void setLoop(true, session.loopStartBeat, Math.max(b, session.loopStartBeat + 0.25)) },
    ]);
  };

  return (
    <div className="relative shrink-0 border-b border-line bg-surface" style={{ width, height: RULER_H }} onContextMenu={onContext}>
      {/* Loop + marker lane */}
      <div
        className="absolute inset-x-0 top-0 cursor-crosshair"
        style={{ height: MARKER_LANE }}
        onPointerDown={onLanePointerDown}
        onPointerMove={onLanePointerMove}
        onPointerUp={onLanePointerUp}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).dataset.loop) return;
          promptMarker(snapTo(beatFromEvent(e, e.currentTarget), false));
        }}
        title="Drag to set the loop · drag the brace to move it · double-click to add a marker"
      >
        <div
          data-loop="move"
          className={cx(
            'absolute bottom-[3px] top-[3px] cursor-grab rounded-sm border transition-colors active:cursor-grabbing',
            session.loopEnabled ? 'border-fg/25 bg-fg/[0.08]' : 'border-line bg-transparent'
          )}
          style={{ left: loopStart * ppb, width: Math.max(4, (loopEnd - loopStart) * ppb) }}
          title={`Loop ${barRangeLabel(loopStart, loopEnd, bpb)} — click to toggle, drag to move`}
        >
          <div data-loop="start" className="absolute -left-[4px] inset-y-0 w-[8px] cursor-ew-resize" />
          <div data-loop="end" className="absolute -right-[4px] inset-y-0 w-[8px] cursor-ew-resize" />
        </div>
        {session.markers.map((m) => (
          <button
            key={m.id}
            className="group absolute inset-y-0 z-[1] flex items-center"
            style={{ left: m.beat * ppb }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => seek(m.beat)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openMenu(e.clientX, e.clientY, [
                { label: `Go to “${m.name}”`, onSelect: () => seek(m.beat) },
                { label: 'Delete marker', danger: true, onSelect: () => void deleteMarker(m.id) },
              ]);
            }}
            title={`${m.name} — click to jump, right-click to delete`}
          >
            <span className="h-full w-[2px] rounded-full" style={{ background: m.color }} />
            <span
              className="ml-1 max-w-[140px] truncate text-2xs font-medium leading-[14px] text-subtle group-hover:text-fg"
            >
              {m.name}
            </span>
          </button>
        ))}
      </div>

      {/* Bars lane */}
      <div
        className="absolute inset-x-0 bottom-0 cursor-text border-t border-line/60"
        style={{ height: RULER_H - MARKER_LANE }}
        onPointerDown={onBarsPointerDown}
        onPointerMove={onBarsPointerMove}
        onPointerUp={onBarsPointerUp}
        title="Click or drag to move the playhead"
      >
        {Array.from({ length: bars }, (_, i) => (
          <div key={i} className="pointer-events-none absolute bottom-0 top-0" style={{ left: i * barW }}>
            <div className={cx('absolute bottom-0 w-px', i % labelEvery === 0 ? 'top-0 bg-line-strong' : 'top-3/4 bg-line')} />
            {i % labelEvery === 0 && <div className="lcd absolute left-1.5 top-[5px] text-2xs text-subtle">{i + 1}</div>}
            {barW >= 48 &&
              Array.from({ length: bpb - 1 }, (_, k) => (
                <div key={k} className="absolute bottom-0 h-[5px] w-px bg-line" style={{ left: (k + 1) * ppb }} />
              ))}
          </div>
        ))}
        {auditionRange && (
          <div
            className="absolute bottom-[4px] h-[5px] rounded-sm border-x border-t border-agent/50"
            style={{ left: auditionRange.start * ppb, width: (auditionRange.end - auditionRange.start) * ppb }}
            title={`A/B plays ${barRangeLabel(auditionRange.start, auditionRange.end, Math.max(1, session.timeSigNumerator))}`}
          />
        )}
        {reviewRange && (
          <div
            className="pointer-events-none absolute bottom-0 h-[3px] rounded-full bg-agent shadow-[0_0_10px_rgb(var(--agent)/0.7)]"
            style={{ left: reviewRange.start * ppb, width: (reviewRange.end - reviewRange.start) * ppb }}
          />
        )}
        <RulerPlayhead ppb={ppb} />
      </div>
    </div>
  );
}

function RulerPlayhead({ ppb }: { ppb: number }) {
  const beat = useStudioStore((s) => s.playheadBeat);
  return (
    <div className="pointer-events-none absolute bottom-0 top-0" style={{ left: beat * ppb }}>
      <div className="absolute bottom-0 top-0 w-px bg-brand" />
      <svg width="11" height="7" viewBox="0 0 11 7" className="absolute -left-[5px] top-0">
        <path d="M0 0h11L5.5 7z" fill="rgb(var(--brand))" />
      </svg>
    </div>
  );
}
