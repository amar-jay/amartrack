import { Clip, MidiNote, SessionState, Track, midiPitchToName, presetInfo } from '../types';
import { barRangeLabel, keyName, trimNumber } from './format';

/**
 * Text the musician hands to their terminal agent. The agent drives the
 * session through the Amartrack CLI / JavaScript SDK, so every reference
 * uses engine IDs and absolute beats that the CLI accepts directly.
 */

export function cli(prefix: string, ...args: string[]): string {
  return [prefix.trim(), ...args].join(' ');
}

const q = (s: string) => JSON.stringify(s);

export function clipReference(clip: Clip, track: Track | undefined, beatsPerBar: number): string {
  const end = clip.startBeat + clip.lengthBeats;
  const kind = clip.type === 'midi' ? `${clip.notes?.length ?? 0} notes` : 'audio';
  return `clip ${clip.id} ${q(clip.name)} on track ${track?.id ?? clip.trackId}${track ? ` ${q(track.name)}` : ''} · beats ${trimNumber(clip.startBeat)}–${trimNumber(end)} (${barRangeLabel(clip.startBeat, end, beatsPerBar)}) · ${kind}`;
}

export function clipCommand(prefix: string, clip: Clip): string {
  return clip.type === 'midi'
    ? cli(prefix, 'notes', '--clip', clip.id)
    : cli(prefix, 'clips', '--clip', clip.id);
}

export function notesReference(clip: Clip, notes: MidiNote[], beatsPerBar: number): string {
  if (!notes.length) return clipReference(clip, undefined, beatsPerBar);
  const offset = clip.contentOffsetBeats ?? 0;
  const starts = notes.map((n) => clip.startBeat + n.startBeat - offset);
  const ends = notes.map((n, i) => starts[i] + n.lengthBeats);
  const lo = Math.min(...starts);
  const hi = Math.max(...ends);
  const list = notes
    .slice(0, 12)
    .map((n) => `${n.id} (${midiPitchToName(n.pitch)} @${trimNumber(n.startBeat)} v${n.velocity})`)
    .join(', ');
  return `${notes.length} note${notes.length === 1 ? '' : 's'} in clip ${clip.id} ${q(clip.name)} · timeline beats ${trimNumber(lo)}–${trimNumber(hi)} (${barRangeLabel(lo, hi, beatsPerBar)}) · ${list}${notes.length > 12 ? ', …' : ''}`;
}

export function notesCommand(prefix: string, clip: Clip, notes: MidiNote[]): string {
  if (!notes.length) return clipCommand(prefix, clip);
  const offset = clip.contentOffsetBeats ?? 0;
  const starts = notes.map((n) => clip.startBeat + n.startBeat - offset);
  const lo = Math.min(...starts);
  const hi = Math.max(...notes.map((n, i) => starts[i] + n.lengthBeats));
  return cli(prefix, 'notes', '--clip', clip.id, '--start', trimNumber(lo), '--end', trimNumber(hi));
}

export function rangeReference(start: number, end: number, beatsPerBar: number): string {
  return `beats ${trimNumber(start)}–${trimNumber(end)} (${barRangeLabel(start, end, beatsPerBar)})`;
}

export function trackReference(track: Track): string {
  const preset = presetInfo(track.instrumentPreset)?.label ?? track.instrumentPreset;
  return `track ${track.id} ${q(track.name)} (${track.type}, ${preset}) · ${track.clips.length} clip${track.clips.length === 1 ? '' : 's'}`;
}

export interface BriefingContext {
  session: SessionState;
  engineUrl: string;
  cliPrefix: string;
  focus?: string;
}

export function agentBriefing({ session, engineUrl, cliPrefix, focus }: BriefingContext): string {
  const bpb = session.timeSigNumerator || 4;
  const bars = Math.ceil(session.lengthBeats / bpb);
  const tracks = session.tracks
    .map((t) => {
      const preset = presetInfo(t.instrumentPreset)?.label ?? t.instrumentPreset;
      const clips = t.clips
        .map(
          (c) =>
            `    - ${c.id} ${q(c.name)} beats ${trimNumber(c.startBeat)}–${trimNumber(c.startBeat + c.lengthBeats)}${
              c.type === 'midi' ? ` (${c.notes?.length ?? 0} notes)` : ' (audio)'
            }${c.muted ? ' [muted]' : ''}`
        )
        .join('\n');
      return `- ${t.id} ${q(t.name)} — ${t.type}, ${preset}, ${t.volumeDb.toFixed(1)} dB${t.mute ? ', muted' : ''}${
        t.plugins.filter((p) => !p.isInstrument).length
          ? `, fx: ${t.plugins
              .filter((p) => !p.isInstrument)
              .map((p) => p.name)
              .join(' → ')}`
          : ''
      }${clips ? `\n${clips}` : ''}`;
    })
    .join('\n');
  const loop = session.loopEnabled
    ? `Loop: ${rangeReference(session.loopStartBeat, session.loopEndBeat, bpb)}`
    : 'Loop: off';

  return `You are producing music in a live Amartrack session (Tracktion Engine). You work in the background through the Amartrack CLI and JavaScript SDK; the musician watches, auditions, and keeps or reverts your changes in the web studio.

Engine: ${engineUrl}  (export AMARTRACK_ENGINE_URL=${engineUrl})
CLI:    ${cli(cliPrefix, '<command>')}   — run from the amartrack repo; see docs/agent-cli.md

Session ${q(session.name)} · ${session.tempo} BPM · ${session.timeSigNumerator}/${session.timeSigDenominator} · ${keyName(session.keyRoot, session.keyScale)} · ${bars} bars · revision ${session.revision}
${loop}
${focus ? `Musician's focus: ${focus}\n` : ''}
Tracks:
${tracks || '- (no tracks yet)'}

How to work:
1. Inspect before editing: ${cli(cliPrefix, 'notes', '--clip', 'CLIP_ID', '--start', 'A', '--end', 'B')}
2. Write code when it helps. A script module gets the SDK: ${cli(cliPrefix, 'run', './idea.mjs', '--', 'ARGS')}
   export default async (studio, args) => studio.transaction({ title, prompt }, async (edit) => { … })
3. Group each musical idea into one transaction with a clear title and the intent as prompt — that becomes the musician's review card with A/B audio.
4. Beats are absolute quarter notes from 0 (bar 1 = beat 0); ranges are half-open [start, end). Note startBeat is in clip-sequence coordinates.
5. Poll the musician's cues: ${cli(cliPrefix, 'cues')}; ack with cue-ack ID, resolve with cue-done ID "note".
6. Check your work: ${cli(cliPrefix, 'render', './check.wav', '--start', 'A', '--end', 'B')} and ${cli(cliPrefix, 'history')}.
`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for non-secure contexts
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}
