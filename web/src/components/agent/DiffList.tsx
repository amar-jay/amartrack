import { useStudioStore } from '../../store/studioStore';
import { TransactionRecord } from '../../types';
import { barRangeLabel } from '../../lib/format';
import { findClip } from '../../lib/diff';
import { cx } from '../kit/Button';

function Row({
  sign,
  title,
  detail,
  onClick,
}: {
  sign: '+' | '−' | '~' | '•';
  title: string;
  detail?: string;
  onClick?: () => void;
}) {
  const tone = sign === '+' ? 'text-add' : sign === '−' ? 'text-del' : sign === '~' ? 'text-mod' : 'text-subtle';
  return (
    <button
      disabled={!onClick}
      onClick={onClick}
      className={cx('flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left', onClick && 'hover:bg-fg/[0.05]')}
    >
      <span className={cx('lcd w-3 shrink-0 text-center text-sm font-semibold leading-[18px]', tone)}>{sign}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs leading-[18px] text-fg/90">{title}</span>
        {detail && <span className="block text-2xs leading-4 text-faint">{detail}</span>}
      </span>
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label px-1.5 pb-0.5 pt-1.5">{title}</div>
      {children}
    </div>
  );
}

export function DiffList({ tx }: { tx: TransactionRecord }) {
  const session = useStudioStore((s) => s.session);
  const selectClip = useStudioStore((s) => s.selectClip);
  const d = tx.diff;
  const bpb = session?.timeSigNumerator ?? 4;
  const open = (clipId: string) => {
    if (findClip(session, clipId)) selectClip(clipId, { openEditor: true });
  };
  const globals = [
    d.tempoChanged && `Tempo ${d.tempoChanged.before} → ${d.tempoChanged.after} BPM`,
    d.timeSigChanged && `Meter ${d.timeSigChanged.before} → ${d.timeSigChanged.after}`,
    d.keyChanged && `Key ${d.keyChanged.before} → ${d.keyChanged.after}`,
  ].filter(Boolean) as string[];

  const empty =
    !globals.length &&
    !d.tracksAdded.length &&
    !d.tracksRemoved.length &&
    !d.tracksModified.length &&
    !d.clipsAdded.length &&
    !d.clipsRemoved.length &&
    !d.clipsModified.length &&
    !d.pluginsChanged.length &&
    !d.markersChanged.length;

  if (empty) return <div className="px-1.5 py-1 text-xs text-faint">No structural changes recorded.</div>;

  return (
    <div className="space-y-1">
      {globals.length > 0 && (
        <Section title="Session">
          {globals.map((g) => (
            <Row key={g} sign="~" title={g} />
          ))}
        </Section>
      )}
      {(d.tracksAdded.length > 0 || d.tracksRemoved.length > 0 || d.tracksModified.length > 0) && (
        <Section title="Tracks">
          {d.tracksAdded.map((t) => (
            <Row key={t.trackId} sign="+" title={t.name} detail={`${t.type} · ${t.instrumentPreset}`} />
          ))}
          {d.tracksRemoved.map((t) => (
            <Row key={t.trackId} sign="−" title={t.name} />
          ))}
          {d.tracksModified.map((t) => (
            <Row key={t.trackId} sign="~" title={t.name} detail={t.changes.join(' · ')} />
          ))}
        </Section>
      )}
      {(d.clipsAdded.length > 0 || d.clipsRemoved.length > 0 || d.clipsModified.length > 0) && (
        <Section title="Clips">
          {d.clipsAdded.map((c) => (
            <Row
              key={c.clipId}
              sign="+"
              title={c.name}
              detail={`${c.trackName} · ${barRangeLabel(c.startBeat, c.startBeat + c.lengthBeats, bpb)}${c.noteCount ? ` · ${c.noteCount} notes` : ''}`}
              onClick={() => open(c.clipId)}
            />
          ))}
          {d.clipsModified.map((c) => {
            const notes = [
              c.notesAdded.length && `+${c.notesAdded.length}`,
              c.notesRemoved.length && `−${c.notesRemoved.length}`,
              c.notesModified.length && `~${c.notesModified.length}`,
            ].filter(Boolean);
            return (
              <Row
                key={c.clipId}
                sign="~"
                title={c.name}
                detail={[c.trackName, notes.length ? `notes ${notes.join(' ')}` : null, ...c.changes].filter(Boolean).join(' · ')}
                onClick={() => open(c.clipId)}
              />
            );
          })}
          {d.clipsRemoved.map((c) => (
            <Row key={c.clipId} sign="−" title={c.name} detail={c.trackName} />
          ))}
        </Section>
      )}
      {d.pluginsChanged.length > 0 && (
        <Section title="Devices">
          {d.pluginsChanged.map((p, i) => (
            <Row
              key={`${p.trackId}-${i}`}
              sign={p.action === 'added' ? '+' : p.action === 'removed' ? '−' : '~'}
              title={`${p.pluginName} on ${p.trackName}`}
              detail={p.details}
            />
          ))}
        </Section>
      )}
      {d.markersChanged.length > 0 && (
        <Section title="Markers">
          {d.markersChanged.map((m, i) => (
            <Row
              key={i}
              sign={m.action === 'added' ? '+' : m.action === 'removed' ? '−' : '~'}
              title={m.name}
              detail={barRangeLabel(m.beat, m.beat + 0.01, bpb)}
            />
          ))}
        </Section>
      )}
    </div>
  );
}
