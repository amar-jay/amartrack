import { memo, useRef, useState } from 'react';
import { AudioLines, Clipboard, Drum, Palette, Pencil, Piano, Plus, SlidersHorizontal, Split, Trash2 } from 'lucide-react';
import { useStudioStore } from '../../store/studioStore';
import { useSettings } from '../../store/settingsStore';
import { INSTRUMENT_PRESETS, presetInfo, Track } from '../../types';
import { TRACK_SWATCHES, useTrackPalette } from '../../lib/color';
import { copyText, trackReference } from '../../lib/agentRef';
import { formatDb } from '../../lib/format';
import { cx, IconButton } from '../kit/Button';
import { HSlider, dbToPos, posToDb } from '../kit/Fader';
import { Popover } from '../kit/Overlay';

export function TrackIcon({ type, size = 13 }: { type: Track['type']; size?: number }) {
  if (type === 'drums') return <Drum size={size} />;
  if (type === 'audio') return <AudioLines size={size} />;
  if (type === 'bus') return <Split size={size} className="rotate-180" />;
  return <Piano size={size} />;
}

interface Props {
  track: Track;
  height: number;
  change?: 'added' | 'modified';
}

export const TrackHeader = memo(function TrackHeader({ track, height, change }: Props) {
  const selected = useStudioStore((s) => s.selectedTrackId === track.id);
  const selectTrack = useStudioStore((s) => s.selectTrack);
  const updateTrack = useStudioStore((s) => s.updateTrack);
  const deleteTrack = useStudioStore((s) => s.deleteTrack);
  const openMenu = useStudioStore((s) => s.openContextMenu);
  const setDockTab = useStudioStore((s) => s.setDockTab);
  const toast = useStudioStore((s) => s.toast);
  const density = useSettings((s) => s.density);
  const palette = useTrackPalette(track.color);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(track.name);
  const [colorOpen, setColorOpen] = useState(false);
  const colorAnchor = useRef<HTMLButtonElement>(null);
  const preset = presetInfo(track.instrumentPreset);
  const tracks = useStudioStore((s) => s.session?.tracks);
  const sends = track.plugins.filter((p) => p.type === 'send');
  const fxCount = track.plugins.filter((p) => !p.isInstrument && p.type !== 'send').length;
  const nameOf = (id?: string | null) => tracks?.find((t) => t.id === id)?.name ?? 'bus';
  const feeders = track.type === 'bus' ? (tracks ?? []).filter((t) => t.plugins.some((p) => p.type === 'send' && p.busTrackId === track.id)) : [];
  const compact = density === 'compact';

  const commitName = () => {
    setEditing(false);
    const n = name.trim();
    if (n && n !== track.name) void updateTrack(track.id, { name: n });
    else setName(track.name);
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    selectTrack(track.id);
    openMenu(e.clientX, e.clientY, [
      { label: 'Rename', icon: <Pencil size={13} />, onSelect: () => { setName(track.name); setEditing(true); } },
      { label: 'Change colour…', icon: <Palette size={13} />, onSelect: () => setColorOpen(true) },
      {
        label: 'Copy reference for agent',
        icon: <Clipboard size={13} />,
        onSelect: async () => {
          if (await copyText(trackReference(track))) toast('Track reference copied', 'success', { detail: 'Paste it to your agent.' });
        },
      },
      { separator: true },
      { label: 'Delete track', icon: <Trash2 size={13} />, danger: true, onSelect: () => void deleteTrack(track.id) },
    ]);
  };

  return (
    <div
      className={cx(
        'group relative flex h-full border-b border-r border-line transition-colors',
        selected ? 'bg-raised' : 'bg-surface hover:bg-raised/60'
      )}
      style={{ height }}
      onPointerDown={(e) => {
        if (e.button === 0) selectTrack(track.id);
      }}
      onContextMenu={onContext}
    >
      <button
        ref={colorAnchor}
        aria-label="Track colour"
        title="Track colour"
        className="w-[5px] shrink-0 transition-[width] hover:w-[7px]"
        style={{ background: palette.solid, boxShadow: selected ? `0 0 12px ${palette.alpha(0.6)}` : undefined }}
        onClick={() => setColorOpen(true)}
      />
      <Popover open={colorOpen} onClose={() => setColorOpen(false)} anchor={colorAnchor} width={188}>
        <div className="grid grid-cols-6 gap-1.5 p-1.5">
          {TRACK_SWATCHES.map((c) => (
            <button
              key={c}
              aria-label={`Colour ${c}`}
              className={cx('h-6 w-6 rounded-md border', c === track.color ? 'border-fg' : 'border-transparent hover:border-fg/50')}
              style={{ background: c }}
              onClick={() => {
                setColorOpen(false);
                void updateTrack(track.id, { color: c });
              }}
            />
          ))}
        </div>
      </Popover>

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-1.5 pl-2.5 pr-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0" style={{ color: palette.solid }}>
            <TrackIcon type={track.type} />
          </span>
          {editing ? (
            <input
              autoFocus
              className="field h-6 min-w-0 flex-1 px-1.5 text-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitName();
                if (e.key === 'Escape') {
                  setName(track.name);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <span
              className={cx('min-w-0 flex-1 truncate text-sm font-medium', track.mute ? 'text-faint' : 'text-fg')}
              onDoubleClick={() => {
                setName(track.name);
                setEditing(true);
              }}
              title={`${track.name} — double-click to rename`}
            >
              {track.name}
            </span>
          )}
          {change && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-agent shadow-[0_0_8px_rgb(var(--agent))]"
              title={change === 'added' ? 'Added by the agent' : 'Changed by the agent'}
            />
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            <MuteSolo
              label="M"
              title={track.mute ? 'Unmute' : 'Mute'}
              active={track.mute}
              tone="warn"
              onClick={() => void updateTrack(track.id, { mute: !track.mute })}
            />
            <MuteSolo
              label="S"
              title={track.solo ? 'Unsolo' : 'Solo'}
              active={track.solo}
              tone="accent"
              onClick={() => void updateTrack(track.id, { solo: !track.solo })}
            />
          </div>
        </div>
        {!compact && (
          <div
            className="truncate pl-[19px] text-2xs text-faint"
            title={
              track.type === 'bus'
                ? `Bus: returns ${feeders.map((t) => t.name).join(', ') || 'nothing yet'}`
                : sends.length
                  ? sends.map((p) => `Send → ${nameOf(p.busTrackId)} ${formatDb(p.levelDb ?? 0)} dB${p.preFader ? ' (pre-fader)' : ''}`).join('\n')
                  : preset?.label ?? track.instrumentPreset
            }
          >
            {track.type === 'bus'
              ? `Bus · ${feeders.length ? `from ${feeders.map((t) => t.name).join(', ')}` : 'no sends yet'}`
              : preset
                ? `${preset.label} · ${preset.engine}`
                : track.instrumentPreset}
            {fxCount > 0 && ` · ${fxCount} fx`}
            {sends.map((p) => ` · → ${nameOf(p.busTrackId)}`).join('')}
          </div>
        )}
        <div className="flex items-center gap-2 pl-[19px]">
          <HSlider
            label={`${track.name} volume`}
            value={track.volumeDb}
            min={-60}
            max={6}
            defaultValue={0}
            toPos={dbToPos}
            fromPos={(p) => Math.round(posToDb(p) * 10) / 10}
            format={(v) => `${formatDb(v)} dB`}
            color={palette.solid}
            className="flex-1"
            onCommit={(v) => void updateTrack(track.id, { volumeDb: v })}
          />
          <span className="lcd w-9 shrink-0 text-right text-2xs text-subtle">{formatDb(track.volumeDb)}</span>
        </div>
      </div>
    </div>
  );
});

function MuteSolo({
  label,
  title,
  active,
  tone,
  onClick,
}: {
  label: string;
  title: string;
  active: boolean;
  tone: 'warn' | 'accent';
  onClick: () => void;
}) {
  return (
    <button
      title={title}
      aria-pressed={active}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className={cx(
        'flex h-[18px] w-[18px] items-center justify-center rounded-[4px] font-mono text-[10px] font-bold transition-colors',
        active
          ? tone === 'warn'
            ? 'bg-warn text-on-brand'
            : 'bg-brand text-on-brand'
          : 'border border-line-strong text-faint hover:border-faint hover:text-fg'
      )}
    >
      {label}
    </button>
  );
}

export function AddTrackButton() {
  const addTrack = useStudioStore((s) => s.addTrack);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const groups: Array<{ title: string; type: 'midi' | 'drums' | 'audio' | 'bus' }> = [
    { title: 'Instruments', type: 'midi' },
    { title: 'Drum kits', type: 'drums' },
    { title: 'Audio', type: 'audio' },
  ];
  return (
    <>
      <IconButton ref={anchor} label="Add track" size="xs" active={open} onClick={() => setOpen((o) => !o)}>
        <Plus size={14} />
      </IconButton>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} width={236}>
        <div className="max-h-[420px] overflow-y-auto">
          {groups.map((g) => (
            <div key={g.type} className="pb-1">
              <div className="label flex items-center gap-1.5 px-2 pb-1 pt-2">
                <TrackIcon type={g.type} size={11} />
                {g.title}
              </div>
              {INSTRUMENT_PRESETS.filter((p) => p.type === g.type).map((p) => (
                <button
                  key={p.id}
                  className="flex h-7 w-full items-center justify-between rounded-md px-2 text-left text-sm text-fg/90 hover:bg-fg/[0.07]"
                  onClick={() => {
                    setOpen(false);
                    void addTrack(p.type === 'audio' ? 'Audio' : p.label, p.type, p.id);
                  }}
                >
                  <span>{p.label}</span>
                  <span className="text-2xs text-faint">{p.engine}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="border-t border-line pb-1">
            <div className="label flex items-center gap-1.5 px-2 pb-1 pt-2">
              <TrackIcon type="bus" size={11} />
              Bus
            </div>
            <button
              className="flex h-7 w-full items-center justify-between rounded-md px-2 text-left text-sm text-fg/90 hover:bg-fg/[0.07]"
              title="A return track for shared reverb or delay; other tracks feed it with sends"
              onClick={() => {
                setOpen(false);
                void addTrack('Bus', 'bus', 'none');
              }}
            >
              <span>Return bus</span>
              <span className="text-2xs text-faint">sends</span>
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}
