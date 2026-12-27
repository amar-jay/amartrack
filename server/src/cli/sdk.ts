import { randomUUID } from 'node:crypto';
import { writeFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { EngineClient } from '../engineClient.js';
import type { SessionState } from '../types.js';

export interface BeatRange {
  startBeat?: number;
  endBeat?: number;
}

export interface Selection extends BeatRange {
  trackId?: string;
  clipId?: string;
}

export interface TransactionOptions {
  title: string;
  actor?: 'agent' | 'musician';
  prompt?: string;
}

interface SessionResult {
  ok: boolean;
  session: SessionState;
}

export function validateBeatRange({ startBeat, endBeat }: BeatRange) {
  for (const [name, value] of Object.entries({ startBeat, endBeat })) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      throw new Error(`${name} must be a finite nonnegative beat`);
    }
  }
  if (endBeat !== undefined && endBeat <= (startBeat ?? 0)) {
    throw new Error('endBeat must be greater than startBeat');
  }
}

function overlaps(start: number, end: number, range: BeatRange) {
  return end > (range.startBeat ?? 0) && start < (range.endBeat ?? Infinity) && start < end;
}

const routePart = encodeURIComponent;
const roundBeat = (beat: number) => Math.round(beat * 1000) / 1000;

export class Amartrack extends EngineClient {
  private runningTransaction = false;

  constructor(baseUrl = process.env.AMARTRACK_ENGINE_URL || 'http://127.0.0.1:48080') {
    super(baseUrl.replace(/\/+$/, ''));
  }

  private async send<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
    const text = await response.text();
    let data: { ok?: boolean; error?: string };
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Engine returned non-JSON (${response.status}): ${text.slice(0, 200)}`);
    }
    if (!response.ok || data?.ok === false) {
      throw new Error(data?.error || `Engine request failed (${method} ${path}, HTTP ${response.status})`);
    }
    return data as T;
  }

  async inspectTracks({ trackId, ...range }: Omit<Selection, 'clipId'> = {}) {
    validateBeatRange(range);
    const { session } = await this.getSession();
    const tracks = session.tracks.filter(track => trackId === undefined || track.id === trackId);
    if (trackId !== undefined && tracks.length === 0) throw new Error(`Track not found: ${trackId}`);
    if (range.startBeat === undefined && range.endBeat === undefined) return { revision: session.revision, tracks };
    return {
      revision: session.revision,
      tracks: tracks.map(track => ({
        ...track,
        clips: track.clips.filter(clip => overlaps(clip.startBeat, roundBeat(clip.startBeat + clip.lengthBeats), range)),
      })).filter(track => track.id === trackId || track.clips.length > 0),
    };
  }

  async inspectClips({ trackId, clipId, ...range }: Selection = {}) {
    validateBeatRange(range);
    const { revision, tracks } = await this.inspectTracks({ trackId });
    const clips = tracks.flatMap(track => track.clips).filter(clip => clipId === undefined || clip.id === clipId);
    if (clipId !== undefined && clips.length === 0) throw new Error(`Clip not found: ${clipId}`);
    return {
      revision,
      clips: range.startBeat === undefined && range.endBeat === undefined ? clips : clips.filter(clip =>
        overlaps(clip.startBeat, roundBeat(clip.startBeat + clip.lengthBeats), range)
      ),
    };
  }

  async inspectNotes(selection: Selection = {}) {
    const { revision, clips } = await this.inspectClips(selection);
    const ranged = selection.startBeat !== undefined || selection.endBeat !== undefined;
    const notes = clips.flatMap(clip => {
      const { contentOffsetBeats = 0 } = clip;
      return (clip.notes ?? []).flatMap(note => {
        const clipStartBeat = roundBeat(note.startBeat - contentOffsetBeats);
        const timelineStartBeat = roundBeat(clip.startBeat + clipStartBeat);
        const timelineEndBeat = roundBeat(timelineStartBeat + note.lengthBeats);
        if (ranged && !overlaps(
          Math.max(clip.startBeat, timelineStartBeat),
          Math.min(roundBeat(clip.startBeat + clip.lengthBeats), timelineEndBeat),
          selection,
        )) return [];
        return [{ ...note, trackId: clip.trackId, clipId: clip.id, clipStartBeat, timelineStartBeat, timelineEndBeat }];
      });
    });
    return { revision, notes };
  }

  override updateSession(patch: Record<string, unknown>) {
    return super.updateSession({ actor: 'agent', ...patch });
  }

  private requireOutsideTransaction(operation: string) {
    if (this.runningTransaction) throw new Error(`${operation} must run outside the transaction callback`);
  }

  override newSession(body: Parameters<EngineClient['newSession']>[0] = {}) {
    this.requireOutsideTransaction('newSession');
    return super.newSession(body);
  }

  override loadTemplate(template: string) {
    this.requireOutsideTransaction('loadTemplate');
    return super.loadTemplate(template);
  }

  override beginTransaction(actor: string, title: string, prompt = '') {
    this.requireOutsideTransaction('beginTransaction');
    return super.beginTransaction(actor, title, prompt);
  }

  override commitTransaction() {
    this.requireOutsideTransaction('commitTransaction');
    return super.commitTransaction();
  }

  override abortTransaction() {
    this.requireOutsideTransaction('abortTransaction');
    return super.abortTransaction();
  }

  override acceptTransaction(transactionId: string) {
    this.requireOutsideTransaction('acceptTransaction');
    return super.acceptTransaction(transactionId);
  }

  override revertTransaction(transactionId: string) {
    this.requireOutsideTransaction('revertTransaction');
    return super.revertTransaction(transactionId);
  }

  override undo() {
    this.requireOutsideTransaction('undo');
    return super.undo();
  }

  override redo() {
    this.requireOutsideTransaction('redo');
    return super.redo();
  }

  override addTrack(body: Parameters<EngineClient['addTrack']>[0]) {
    return super.addTrack({ actor: 'agent', ...body });
  }

  override updateTrack(trackId: string, patch: Record<string, unknown>) {
    return super.updateTrack(trackId, { actor: 'agent', ...patch });
  }

  override addMidiClip(trackId: string, body: Parameters<EngineClient['addMidiClip']>[1]) {
    return super.addMidiClip(trackId, { actor: 'agent', ...body });
  }

  override addAudioClip(trackId: string, body: Parameters<EngineClient['addAudioClip']>[1]) {
    return super.addAudioClip(trackId, { actor: 'agent', ...body });
  }

  override updateClip(clipId: string, patch: Record<string, unknown>) {
    return super.updateClip(clipId, { actor: 'agent', ...patch });
  }

  override updatePlugin(trackId: string, pluginId: string, patch: Record<string, unknown>) {
    return super.updatePlugin(trackId, pluginId, { actor: 'agent', ...patch });
  }

  updateNote(clipId: string, noteId: string, patch: Record<string, unknown>) {
    return this.send<SessionResult>(`/api/clips/${routePart(clipId)}/notes/${routePart(noteId)}`, 'PATCH', { actor: 'agent', ...patch });
  }

  deleteNotes(clipId: string, noteIds: string[], actor = 'agent') {
    return this.send<SessionResult>(`/api/clips/${routePart(clipId)}/notes/delete`, 'POST', { noteIds, actor });
  }

  removePlugin(trackId: string, pluginId: string, actor = 'agent') {
    return this.send<SessionResult>(`/api/tracks/${routePart(trackId)}/plugins/${routePart(pluginId)}?actor=${routePart(actor)}`, 'DELETE');
  }

  deleteMarker(markerId: string, actor = 'agent') {
    return this.send<SessionResult>(`/api/markers/${routePart(markerId)}?actor=${routePart(actor)}`, 'DELETE');
  }

  listSavedSessions() {
    return this.send<{ ok: boolean; sessions: { name: string; filePath: string; sizeBytes: number; modifiedAt: string }[] }>('/api/sessions');
  }

  saveSession(filePath?: string) {
    this.requireOutsideTransaction('saveSession');
    return this.send<SessionResult & { filePath: string }>('/api/session/save', 'POST', { filePath });
  }

  loadSession(filePath: string) {
    this.requireOutsideTransaction('loadSession');
    return this.send<SessionResult>('/api/session/load', 'POST', { filePath });
  }

  renderWav(filePath: string, { startBeat, endBeat, trackId }: BeatRange & { trackId?: string } = {}) {
    validateBeatRange({ startBeat, endBeat });
    const query = new URLSearchParams();
    if (startBeat !== undefined) query.set('startBeat', String(startBeat));
    if (endBeat !== undefined) query.set('endBeat', String(endBeat));
    if (trackId !== undefined) query.set('trackId', trackId);
    return this.downloadWav(`/api/audio/mix?${query}`, filePath);
  }

  renderTransactionWav(filePath: string, transactionId: string, version: 'before' | 'after') {
    if (version !== 'before' && version !== 'after') throw new Error('Version must be before or after');
    return this.downloadWav(`/api/audio/transactions/${routePart(transactionId)}/${version}`, filePath);
  }

  private async downloadWav(path: string, filePath: string) {
    const response = await fetch(`${this.baseUrl}${path}`);
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'audio/wav') {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error || `Engine did not return a WAV file (HTTP ${response.status})`);
    }
    const wav = Buffer.from(await response.arrayBuffer());
    if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Engine returned an invalid WAV header');
    }
    const destination = resolve(filePath);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, wav, { flag: 'wx' });
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    return { filePath: destination, sizeBytes: wav.length };
  }

  async transaction<T>({ title, actor = 'agent', prompt = '' }: TransactionOptions, edit: (studio: this) => T | Promise<T>) {
    if (this.runningTransaction) throw new Error('A transaction is already running on this SDK instance');
    if (!title?.trim()) throw new Error('A transaction title is required');
    this.runningTransaction = true;
    try {
      await super.beginTransaction(actor, title, prompt);
      try {
        const result = await edit(this);
        const commit = await super.commitTransaction();
        return { ...commit, result };
      } catch (error) {
        try {
          await super.abortTransaction();
        } catch (rollbackError) {
          const failure = error instanceof Error ? error.message : String(error);
          const rollback = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
          throw new AggregateError([error, rollbackError], `${failure}. Transaction abort failed: ${rollback}`);
        }
        throw error;
      }
    } finally {
      this.runningTransaction = false;
    }
  }
}
