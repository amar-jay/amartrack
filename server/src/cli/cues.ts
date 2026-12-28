import type { Amartrack } from './sdk.js';
import type { Clip, SessionState } from '../types.js';

/** A musician's cue, as stored by the studio server. */
export interface Cue {
  id: string;
  text: string;
  kind: 'note' | 'sample';
  trackId?: string | null;
  clipId?: string | null;
  startBeat?: number | null;
  endBeat?: number | null;
  status: 'open' | 'seen' | 'done';
  createdAt: string;
  updatedAt: string;
  agentNote?: string;
  transactionIds?: string[];
}

export class CueClient {
  constructor(readonly baseUrl = (process.env.AMARTRACK_SERVER_URL || 'http://127.0.0.1:48090').replace(/\/+$/, '')) {}

  private async request<T>(route: string, init?: { method: string; body: unknown }) {
    const response = await fetch(`${this.baseUrl}${route}`, init
      ? { method: init.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }
      : undefined);
    const data = await response.json().catch(() => null) as ({ ok?: boolean; error?: string } & T) | null;
    if (!response.ok || !data || data.ok === false) throw new Error(data?.error || `Cue request failed (${response.status})`);
    return data;
  }

  list(all = false) {
    return this.request<{ cues: Cue[] }>(`/api/cues${all ? '?all=1' : ''}`);
  }

  get(id: string) {
    return this.request<{ cue: Cue }>(`/api/cues/${encodeURIComponent(id)}`);
  }

  /** Oldest open cue; with waitSeconds, blocks until one arrives (null on timeout). */
  next(waitSeconds = 0) {
    return this.request<{ cue: Cue | null }>(`/api/cues/next${waitSeconds ? `?wait=${waitSeconds}` : ''}`);
  }

  update(id: string, patch: { status?: Cue['status']; agentNote?: string; transactionId?: string }) {
    return this.request<{ cue: Cue }>(`/api/cues/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
  }
}

const round = (value: number) => Math.round(value * 1000) / 1000;

function describeClip(clip: Clip, trackName: string, range: { startBeat: number; endBeat: number }) {
  const base = {
    id: clip.id, trackId: clip.trackId, trackName, type: clip.type, name: clip.name,
    startBeat: clip.startBeat, endBeat: round(clip.startBeat + clip.lengthBeats), muted: clip.muted,
  };
  if (clip.type === 'midi') {
    const offset = clip.contentOffsetBeats ?? 0;
    const notes = clip.notes ?? [];
    const inRange = notes.filter(note => {
      const start = clip.startBeat + note.startBeat - offset;
      return start < range.endBeat && start + note.lengthBeats > range.startBeat;
    });
    const pitches = inRange.map(note => note.pitch);
    return {
      ...base, noteCount: notes.length, notesInRange: inRange.length,
      ...(pitches.length ? { pitchRange: [Math.min(...pitches), Math.max(...pitches)] } : {}),
    };
  }
  return {
    ...base, sourceFile: clip.sourceFile, offsetSeconds: clip.offsetSeconds, sourceEndSeconds: clip.sourceEndSeconds,
    sourceDurationSeconds: clip.sourceDurationSeconds, gainDb: clip.gainDb, fadeInBeats: clip.fadeInBeats,
    fadeOutBeats: clip.fadeOutBeats, pitchSemitones: clip.pitchSemitones, speedRatio: clip.speedRatio, reversed: clip.reversed,
  };
}

/**
 * Everything an agent needs to act on a cue: where it is in bars and seconds, the
 * track and clips under it, the sample clip in full, and the session's revision.
 */
export function cueContext(cue: Cue, session: SessionState) {
  const beatsPerBar = session.timeSigNumerator * 4 / session.timeSigDenominator;
  const sampleClip = cue.clipId
    ? session.tracks.flatMap(track => track.clips).find(clip => clip.id === cue.clipId) ?? null
    : null;
  const startBeat = cue.startBeat ?? sampleClip?.startBeat ?? 0;
  const endBeat = cue.endBeat ?? (sampleClip ? round(sampleClip.startBeat + sampleClip.lengthBeats) : session.lengthBeats);
  const range = { startBeat, endBeat };
  const secondsPerBeat = 60 / session.tempo;
  const track = cue.trackId ? session.tracks.find(t => t.id === cue.trackId) ?? null : null;
  const clips = session.tracks.flatMap(t => t.clips
    .filter(clip => clip.startBeat < endBeat && clip.startBeat + clip.lengthBeats > startBeat)
    .map(clip => describeClip(clip, t.name, range)));
  const bar = (beat: number) => Math.floor(beat / beatsPerBar) + 1;
  return {
    cue,
    revision: session.revision,
    session: {
      name: session.name, tempo: session.tempo, keyRoot: session.keyRoot, keyScale: session.keyScale,
      timeSignature: `${session.timeSigNumerator}/${session.timeSigDenominator}`, lengthBeats: session.lengthBeats,
    },
    range: {
      startBeat, endBeat, wholeSong: cue.startBeat == null && cue.endBeat == null && !sampleClip,
      bars: { first: bar(startBeat), last: bar(Math.max(startBeat, endBeat - 1e-6)) },
      seconds: { start: round(startBeat * secondsPerBeat), end: round(endBeat * secondsPerBeat) },
    },
    track: track && {
      id: track.id, name: track.name, type: track.type, instrumentPreset: track.instrumentPreset,
      volumeDb: track.volumeDb, pan: track.pan, mute: track.mute, solo: track.solo,
      plugins: track.plugins.map(plugin => plugin.type),
    },
    sampleClip: sampleClip && describeClip(sampleClip, session.tracks.find(t => t.id === sampleClip.trackId)?.name ?? '', range),
    clips,
  };
}

/** Context plus, optionally, rendered excerpts of the cue's passage to listen to. */
export async function cueBrief(studio: Amartrack, cue: Cue, listenDirectory?: string) {
  const { session } = await studio.getSession();
  const context = cueContext(cue, session);
  if (!listenDirectory) return context;
  const { startBeat, endBeat } = context.range;
  const { resolve } = await import('node:path');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(listenDirectory, { recursive: true });
  const listen: Record<string, unknown> = {
    mix: await studio.renderWav(resolve(listenDirectory, `${cue.id}-mix.wav`), { startBeat, endBeat }),
  };
  const trackIds = [...new Set([context.track?.id, context.sampleClip?.trackId].filter((id): id is string => !!id))];
  for (const trackId of trackIds) {
    listen[trackId] = await studio.renderWav(resolve(listenDirectory, `${cue.id}-${trackId}.wav`), { startBeat, endBeat, trackId });
  }
  return { ...context, listen };
}
