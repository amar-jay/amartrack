import { Clip, MidiNote, SessionState, TransactionRecord } from '../types';

export type ClipChange = 'added' | 'modified';

export function clipChangeMap(tx: TransactionRecord | null | undefined): Map<string, ClipChange> {
  const map = new Map<string, ClipChange>();
  if (!tx) return map;
  for (const c of tx.diff.clipsAdded) map.set(c.clipId, 'added');
  for (const c of tx.diff.clipsModified) if (!map.has(c.clipId)) map.set(c.clipId, 'modified');
  return map;
}

export function trackChangeMap(tx: TransactionRecord | null | undefined): Map<string, 'added' | 'modified'> {
  const map = new Map<string, 'added' | 'modified'>();
  if (!tx) return map;
  for (const t of tx.diff.tracksAdded) map.set(t.trackId, 'added');
  for (const t of tx.diff.tracksModified) if (!map.has(t.trackId)) map.set(t.trackId, 'modified');
  for (const p of tx.diff.pluginsChanged) if (!map.has(p.trackId)) map.set(p.trackId, 'modified');
  return map;
}

export function findClip(session: SessionState | null, clipId: string | null): Clip | undefined {
  if (!session || !clipId) return undefined;
  for (const t of session.tracks) {
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return c;
  }
  return undefined;
}

/** Timeline beat of a MIDI note (sequence coordinates → arrangement). */
export function noteTimelineBeat(clip: Clip, note: MidiNote): number {
  return clip.startBeat + note.startBeat - (clip.contentOffsetBeats ?? 0);
}

/** Absolute beat range touched by a transaction, snapped outward to bars. */
export function touchedRange(
  tx: TransactionRecord | null | undefined,
  session: SessionState | null
): { start: number; end: number } | null {
  if (!tx || !session) return null;
  let lo = Infinity;
  let hi = -Infinity;
  const widen = (a: number, b: number) => {
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  };
  for (const c of tx.diff.clipsAdded) widen(c.startBeat, c.startBeat + c.lengthBeats);
  for (const mc of tx.diff.clipsModified) {
    const clip = findClip(session, mc.clipId);
    if (!clip) continue;
    const notes = [...mc.notesAdded, ...mc.notesRemoved, ...mc.notesModified.flatMap((m) => [m.before, m.after])];
    if (notes.length) {
      for (const n of notes) {
        const s = noteTimelineBeat(clip, n);
        widen(s, s + n.lengthBeats);
      }
    } else {
      widen(clip.startBeat, clip.startBeat + clip.lengthBeats);
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  const bpb = Math.max(1, session.timeSigNumerator || 4);
  const start = Math.max(0, Math.floor(lo / bpb) * bpb);
  const end = Math.max(start + bpb, Math.ceil(hi / bpb) * bpb);
  return { start, end };
}

export interface DiffStats {
  tracks: { added: number; removed: number; modified: number };
  clips: { added: number; removed: number; modified: number };
  notes: { added: number; removed: number; modified: number };
  plugins: number;
  markers: number;
  global: string[];
}

export function diffStats(tx: TransactionRecord): DiffStats {
  const d = tx.diff;
  const notes = { added: 0, removed: 0, modified: 0 };
  for (const c of d.clipsAdded) notes.added += c.noteCount ?? 0;
  for (const c of d.clipsModified) {
    notes.added += c.notesAdded.length;
    notes.removed += c.notesRemoved.length;
    notes.modified += c.notesModified.length;
  }
  const global: string[] = [];
  if (d.tempoChanged) global.push(`Tempo ${d.tempoChanged.before} → ${d.tempoChanged.after}`);
  if (d.timeSigChanged) global.push(`Meter ${d.timeSigChanged.before} → ${d.timeSigChanged.after}`);
  if (d.keyChanged) global.push(`Key ${d.keyChanged.before} → ${d.keyChanged.after}`);
  return {
    tracks: { added: d.tracksAdded.length, removed: d.tracksRemoved.length, modified: d.tracksModified.length },
    clips: { added: d.clipsAdded.length, removed: d.clipsRemoved.length, modified: d.clipsModified.length },
    notes,
    plugins: d.pluginsChanged.length,
    markers: d.markersChanged.length,
    global,
  };
}

export interface ClipNoteDiff {
  allAdded: boolean;
  added: Set<string>;
  modified: Map<string, MidiNote>;
  removed: MidiNote[];
}

export function clipNoteDiff(tx: TransactionRecord | null | undefined, clipId: string | null): ClipNoteDiff | null {
  if (!tx || !clipId) return null;
  if (tx.diff.clipsAdded.some((c) => c.clipId === clipId)) {
    return { allAdded: true, added: new Set(), modified: new Map(), removed: [] };
  }
  const mc = tx.diff.clipsModified.find((c) => c.clipId === clipId);
  if (!mc) return null;
  return {
    allAdded: false,
    added: new Set(mc.notesAdded.map((n) => n.id)),
    modified: new Map(mc.notesModified.map((m) => [m.after.id, m.before])),
    removed: mc.notesRemoved,
  };
}

/** The first clip a transaction touched, for auto-focus. */
export function primaryClip(tx: TransactionRecord): { clipId: string; trackId: string } | null {
  const m = tx.diff.clipsModified[0];
  if (m) return { clipId: m.clipId, trackId: m.trackId };
  const a = tx.diff.clipsAdded[0];
  if (a) return { clipId: a.clipId, trackId: a.trackId };
  return null;
}
