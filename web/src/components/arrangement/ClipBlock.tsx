import { memo, useEffect, useMemo, useRef, useState, PointerEvent as ReactPointerEvent } from 'react';
import { Clipboard, Copy, Pencil, Scissors, Trash2, Volume2, VolumeX } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { useSettings } from '../../store/settingsStore';
import { Clip, Track } from '../../types';
import { useTrackPalette } from '../../lib/color';
import { clipCommand, clipReference, copyText } from '../../lib/agentRef';
import { snapBeat } from '../../lib/format';
import { cx } from '../ui/Button';
import { themeInfo } from '../../theme/themes';

interface Props {
  clip: Clip;
  track: Track;
  ppb: number;
  height: number;
  bpb: number;
  change?: 'added' | 'modified';
  snapFn: (ppb: number, bpb: number, free: boolean) => number;
}

type Drag = { mode: 'move' | 'resize'; x: number; start: number; length: number; moved: boolean };

export const ClipBlock = memo(function ClipBlock({ clip, track, ppb, height, bpb, change, snapFn }: Props) {
  const selected = useStudioStore((s) => s.selectedClipId === clip.id);
  const selectClip = useStudioStore((s) => s.selectClip);
  const updateClip = useStudioStore((s) => s.updateClip);
  const duplicateClip = useStudioStore((s) => s.duplicateClip);
  const splitClip = useStudioStore((s) => s.splitClip);
  const deleteClip = useStudioStore((s) => s.deleteClip);
  const openMenu = useStudioStore((s) => s.openContextMenu);
  const openPrompt = useStudioStore((s) => s.openPrompt);
  const toast = useStudioStore((s) => s.toast);
  const cliPrefix = useSettings((s) => s.cliPrefix);
  const palette = useTrackPalette(track.color);
  const dark = themeInfo(useSettings((s) => s.theme)).dark;
  const [preview, setPreview] = useState<{ start: number; length: number } | null>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    setPreview(null);
  }, [clip.startBeat, clip.lengthBeats]);

  const start = preview?.start ?? clip.startBeat;
  const length = preview?.length ?? clip.lengthBeats;
  const left = start * ppb;
  const width = Math.max(6, length * ppb);
  const headerH = height >= 60 ? 17 : 15;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    selectClip(clip.id);
    const rect = e.currentTarget.getBoundingClientRect();
    const nearRight = rect.right - e.clientX < 7 && rect.width > 14;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode: nearRight ? 'resize' : 'move', x: e.clientX, start: clip.startBeat, length: clip.lengthBeats, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    const snap = snapFn(ppb, bpb, e.altKey);
    if (d.mode === 'move') {
      const s = Math.max(0, snapBeat(d.start + dx / ppb, snap));
      setPreview({ start: s, length: d.length });
    } else {
      const end = snapBeat(d.start + d.length + dx / ppb, snap);
      setPreview({ start: d.start, length: Math.max(snap, end - d.start) });
    }
  };
  const onPointerUp = async () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved || !preview) {
      setPreview(null);
      return;
    }
    if (Math.abs(preview.start - clip.startBeat) < 1e-6 && Math.abs(preview.length - clip.lengthBeats) < 1e-6) {
      setPreview(null);
      return;
    }
    const ok = await updateClip(clip.id, { startBeat: preview.start, lengthBeats: preview.length });
    if (!ok) setPreview(null);
  };

  const rename = () =>
    openPrompt({
      title: 'Rename clip',
      label: 'Clip name',
      initial: clip.name,
      confirm: 'Rename',
      onSubmit: (name) => {
        if (name.trim()) void updateClip(clip.id, { name: name.trim() });
      },
    });

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    selectClip(clip.id);
    openMenu(e.clientX, e.clientY, [
      { label: 'Open in editor', onSelect: () => selectClip(clip.id, { openEditor: true }) },
      { label: 'Rename…', icon: <Pencil size={13} />, onSelect: rename },
      { label: 'Duplicate', icon: <Copy size={13} />, hint: 'Ctrl D', onSelect: () => void duplicateClip(clip.id) },
      { label: 'Split at playhead', icon: <Scissors size={13} />, hint: 'S', onSelect: () => void splitClip(clip.id) },
      {
        label: clip.muted ? 'Unmute clip' : 'Mute clip',
        icon: clip.muted ? <Volume2 size={13} /> : <VolumeX size={13} />,
        onSelect: () => void updateClip(clip.id, { muted: !clip.muted }),
      },
      { separator: true },
      {
        label: 'Copy reference for agent',
        icon: <Clipboard size={13} />,
        onSelect: async () => {
          const text = `${clipReference(clip, track, bpb)}\n${clipCommand(cliPrefix, clip)}`;
          if (await copyText(text)) toast('Clip reference copied', 'success', { detail: 'Paste it to your agent.' });
        },
      },
      { separator: true },
      { label: 'Delete', icon: <Trash2 size={13} />, hint: 'Del', danger: true, onSelect: () => void deleteClip(clip.id) },
    ]);
  };

  const agentRing =
    change === 'added'
      ? 'shadow-agent-glow'
      : change === 'modified'
        ? 'shadow-[0_0_0_1px_rgb(var(--agent)/0.75),0_0_14px_-3px_rgb(var(--agent)/0.6)]'
        : '';

  return (
    <div
      className={cx(
        'group absolute top-[3px] flex cursor-default flex-col overflow-hidden rounded-[5px] border transition-[box-shadow] duration-100',
        preview ? 'z-[5] opacity-90' : 'z-[2]',
        clip.muted && 'opacity-45',
        agentRing
      )}
      style={{
        left,
        width,
        height: height - 7,
        background: selected ? palette.alpha(dark ? 0.3 : 0.32) : palette.alpha(dark ? 0.17 : 0.2),
        borderColor: selected ? 'rgb(var(--fg) / 0.85)' : palette.alpha(0.55),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setPreview(null);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        selectClip(clip.id, { openEditor: true });
      }}
      onContextMenu={onContext}
      title={`${clip.name}${clip.muted ? ' (muted)' : ''}`}
    >
      <div
        className="flex shrink-0 items-center gap-1 px-1.5"
        style={{ height: headerH, background: selected ? palette.alpha(0.6) : palette.alpha(dark ? 0.36 : 0.5) }}
      >
        {clip.muted && <VolumeX size={10} className="shrink-0 text-fg/80" />}
        <span className="min-w-0 flex-1 truncate text-2xs font-semibold text-fg">{width > 28 ? clip.name : ''}</span>
        {change && width > 60 && (
          <span className="shrink-0 rounded-[3px] bg-agent px-1 font-mono text-[9px] font-bold leading-[13px] text-on-accent">
            {change === 'added' ? 'NEW' : 'EDIT'}
          </span>
        )}
      </div>
      <div className={cx('relative min-h-0 flex-1', clip.muted && 'hatch')}>
        {clip.type === 'midi' ? (
          <MidiMinimap clip={clip} length={length} color={palette.solid} />
        ) : (
          <Waveform peaks={clip.peaks ?? []} color={palette.solid} gainDb={clip.gainDb ?? 0} />
        )}
      </div>
      <div className="absolute inset-y-0 right-0 w-[6px] cursor-ew-resize opacity-0 transition-opacity group-hover:opacity-100">
        <div className="absolute inset-y-[30%] right-[2px] w-[2px] rounded-full bg-fg/60" />
      </div>
    </div>
  );
});

function MidiMinimap({ clip, length, color }: { clip: Clip; length: number; color: string }) {
  const notes = clip.notes ?? [];
  const geo = useMemo(() => {
    if (!notes.length) return null;
    let lo = 127;
    let hi = 0;
    for (const n of notes) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    const pad = Math.max(1, Math.round((hi - lo) * 0.08));
    return { lo: lo - pad, range: Math.max(6, hi - lo + 1 + pad * 2) };
  }, [notes]);
  if (!geo) return null;
  const offset = clip.contentOffsetBeats ?? 0;
  const rowH = 100 / geo.range;
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${length * 100} 100`} preserveAspectRatio="none">
      {notes.map((n) => {
        const x = (n.startBeat - offset) * 100;
        if (x > length * 100 || x + n.lengthBeats * 100 < 0) return null;
        const y = 100 - (n.pitch - geo.lo + 1) * rowH;
        return (
          <rect
            key={n.id}
            x={x}
            y={y + rowH * 0.1}
            width={Math.max(6, n.lengthBeats * 100 - 4)}
            height={Math.max(1.6, rowH * 0.8)}
            fill={color}
            opacity={0.45 + (n.velocity / 127) * 0.55}
          />
        );
      })}
    </svg>
  );
}

function Waveform({ peaks, color, gainDb }: { peaks: number[]; color: string; gainDb: number }) {
  const path = useMemo(() => {
    if (!peaks.length) return '';
    const g = Math.pow(10, gainDb / 20);
    const n = peaks.length;
    const top: string[] = [];
    const bottom: string[] = [];
    for (let i = 0; i < n; i++) {
      const v = Math.min(1, Math.abs(peaks[i]) * g) * 48;
      const x = (i / (n - 1)) * 1000;
      top.push(`${x.toFixed(1)},${(50 - v).toFixed(1)}`);
      bottom.push(`${x.toFixed(1)},${(50 + v).toFixed(1)}`);
    }
    return `M0,50 L${top.join(' L')} L1000,50 L${bottom.reverse().join(' L')} Z`;
  }, [peaks, gainDb]);
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 100" preserveAspectRatio="none">
      <line x1="0" y1="50" x2="1000" y2="50" stroke={color} strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path d={path} fill={color} fillOpacity="0.75" />
    </svg>
  );
}
