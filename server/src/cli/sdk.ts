import { randomUUID } from 'node:crypto';
import { writeFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { EngineClient } from '../engineClient.js';
import { analyzeWav } from './audio.js';
import { CueClient, cueBrief, type Cue } from './cues.js';
import type { AutomationLane, AutomationPoint, SessionState } from '../types.js';

export interface PitchNote {
  startBeat: number; endBeat: number; startSeconds: number; endSeconds: number;
  midi: number; note: string; cents: number; centsSpread: number;
  inKey: boolean; keyNote: string; centsFromKeyNote: number;
}

export interface PitchReport {
  summary: { voicedSeconds: number; notes: number; medianAbsCents: number; framesWithin20CentsPct: number;
    medianAbsCentsFromKey: number; notesOutOfKey: number; key: string };
  notes: PitchNote[];
  contour: [number, number | null][];
}

export interface SibilanceReport {
  events: { startBeat: number; endBeat: number; peakHighBandDb: number }[];
  count: number;
  loudestHighBandDb: number | null;
}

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
  /** Begin only if the session is still at this revision (what you inspected). */
  expectedRevision?: number;
}

export interface RenderOptions extends BeatRange {
  trackId?: string;
  trackIds?: string[];
  /** Seconds per entry of windowRmsDbfs in the returned stats (default 1). */
  windowSeconds?: number;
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

  /** The musician's cues, from the studio server (AMARTRACK_SERVER_URL). */
  readonly cues: CueClient;

  constructor(baseUrl = process.env.AMARTRACK_ENGINE_URL || 'http://127.0.0.1:48080', serverUrl?: string) {
    super(baseUrl.replace(/\/+$/, ''));
    this.cues = new CueClient(serverUrl);
  }

  /** A cue with its musical context; with listenDirectory, also renders the passage. */
  cueBrief(cue: Cue, listenDirectory?: string) {
    return cueBrief(this, cue, listenDirectory);
  }

  private async send<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { ...this.writeHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data: { ok?: boolean; error?: string };
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Engine returned non-JSON (${response.status}): ${text.slice(0, 200)}`);
    }
    if (!response.ok || data?.ok === false) {
      throw EngineClient.failure(data, `Engine request failed (${method} ${path}, HTTP ${response.status})`, response.status);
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

  override loadTemplate(template: string, options: { force?: boolean } = {}) {
    this.requireOutsideTransaction('loadTemplate');
    return super.loadTemplate(template, options);
  }

  override beginTransaction(actor: string, title: string, prompt = '') {
    this.requireOutsideTransaction('beginTransaction');
    return super.beginTransaction(actor, title, prompt);
  }

  override commitTransaction() {
    this.requireOutsideTransaction('commitTransaction');
    return super.commitTransaction();
  }

  override abortTransaction(options: { force?: boolean } = {}) {
    this.requireOutsideTransaction('abortTransaction');
    return super.abortTransaction(options);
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

  loadSession(filePath: string, options: { force?: boolean } = {}) {
    this.requireOutsideTransaction('loadSession');
    return this.send<SessionResult & { backupPath?: string }>('/api/session/load', 'POST', { filePath, ...options });
  }

  /** Revision, unsaved-changes flag and active transaction lock. Cheap to poll. */
  async status() {
    return (await this.sessionStatus()).status;
  }

  renderWav(filePath: string, { startBeat, endBeat, trackId, trackIds, windowSeconds }: RenderOptions = {}) {
    validateBeatRange({ startBeat, endBeat });
    const query = new URLSearchParams();
    if (startBeat !== undefined) query.set('startBeat', String(startBeat));
    if (endBeat !== undefined) query.set('endBeat', String(endBeat));
    for (const id of [...(trackId ? [trackId] : []), ...(trackIds ?? [])]) query.append('trackId', id);
    return this.downloadWav(`/api/audio/mix?${query}`, filePath, windowSeconds);
  }

  /** Render each track (or the given ones) to its own WAV in a directory, with stats. */
  async renderStems(directory: string, { trackIds, ...options }: RenderOptions = {}) {
    const { session } = await this.getSession();
    const tracks = session.tracks.filter(track => !trackIds || trackIds.includes(track.id));
    const stems = [];
    for (const [index, track] of tracks.entries()) {
      const safe = track.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 40) || 'track';
      const file = resolve(directory, `${String(index + 1).padStart(2, '0')}-${safe}.wav`);
      stems.push({ trackId: track.id, name: track.name, muted: track.mute ?? false, ...await this.renderWav(file, { ...options, trackId: track.id }) });
    }
    return { revision: session.revision, stems };
  }

  /**
   * Download a transaction's before/after audio. scope "song" (default) starts at beat 0;
   * "passage" covers transaction.audition.startBeat..endBeat only.
   */
  renderTransactionWav(filePath: string, transactionId: string, version: 'before' | 'after', scope: 'song' | 'passage' = 'song') {
    if (version !== 'before' && version !== 'after') throw new Error('Version must be before or after');
    if (scope !== 'song' && scope !== 'passage') throw new Error('Scope must be song or passage');
    return this.downloadWav(`/api/audio/transactions/${routePart(transactionId)}/${version}?scope=${scope}`, filePath);
  }

  /**
   * Send a track to a bus track (created with addTrack type "bus"). Post-fader by default.
   * The send appears in the track's plugins as type "send"; change it with updatePlugin
   * ({levelDb, preFader}) and automate plugin/<sendId>/send level in dB.
   */
  addSend(trackId: string, busTrackId: string, options: { levelDb?: number; preFader?: boolean } = {}, actor = 'agent') {
    return this.send<SessionResult & { plugin: Record<string, unknown> }>(`/api/tracks/${routePart(trackId)}/sends`, 'POST', { busTrackId, ...options, actor });
  }

  /**
   * Pitch and sibilance read-out. clipId analyses the clip's source audio (before effects);
   * trackId renders the track range (after effects). Beats are absolute arrangement beats.
   */
  analyzePitch({ clipId, trackId, startBeat, endBeat }: Selection) {
    if (!clipId && !trackId) throw new Error('Give a clipId or a trackId');
    validateBeatRange({ startBeat, endBeat });
    const query = new URLSearchParams();
    if (clipId) query.set('clipId', clipId);
    if (trackId) query.set('trackId', trackId);
    if (startBeat !== undefined) query.set('startBeat', String(startBeat));
    if (endBeat !== undefined) query.set('endBeat', String(endBeat));
    return this.send<{ ok: boolean; source: Record<string, unknown>; pitch: PitchReport; sibilance: SibilanceReport }>(`/api/analysis/pitch?${query}`);
  }

  /** Automation lanes and every automatable target on a track (volume, pan, plugin parameters). */
  getAutomation(trackId: string) {
    return this.send<{ ok: boolean; trackId: string; lanes: AutomationLane[] }>(`/api/tracks/${routePart(trackId)}/automation`);
  }

  /** Replace one automation lane. target: volume | pan | plugin/<pluginId>/<paramId>; [] clears it. */
  setAutomation(trackId: string, lane: { target: string; points: AutomationPoint[] }, actor = 'agent') {
    return this.send<SessionResult & { lane: AutomationLane }>(`/api/tracks/${routePart(trackId)}/automation`, 'PUT', { ...lane, actor });
  }

  /** Render a range to a new WAV asset with provenance; with targetTrackId, also place it (an edit). */
  bounce(options: { startBeat?: number; endBeat?: number; trackIds?: string[]; name?: string; targetTrackId?: string; placeAtBeat?: number } = {}, actor = 'agent') {
    validateBeatRange(options);
    return this.send<{ ok: boolean; file: string; provenance: Record<string, unknown>; clip?: unknown; session?: SessionState }>(
      '/api/audio/bounce', 'POST', { ...options, actor });
  }

  /** Copy the session and every referenced media file into a portable bundle (engine-side paths). */
  collectProject(options: { directory?: string; zip?: boolean } = {}) {
    return this.send<{ ok: boolean; complete: boolean; directory: string; edit: string; assets: number; missing: string[]; unresolved: string[]; zip?: string; zipError?: string }>(
      '/api/session/collect', 'POST', options);
  }

  private async downloadWav(path: string, filePath: string, windowSeconds = 1) {
    const response = await fetch(`${this.baseUrl}${path}`);
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'audio/wav') {
      const body = await response.json().catch(() => null) as { error?: string; code?: string } | null;
      throw EngineClient.failure(body, `Engine did not return a WAV file (HTTP ${response.status})`, response.status);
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
    return { filePath: destination, sizeBytes: wav.length, stats: analyzeWav(wav, windowSeconds) };
  }

  async transaction<T>({ title, actor = 'agent', prompt = '', expectedRevision }: TransactionOptions, edit: (studio: this) => T | Promise<T>) {
    if (this.runningTransaction) throw new Error('A transaction is already running on this SDK instance');
    if (!title?.trim()) throw new Error('A transaction title is required');
    this.runningTransaction = true;
    const previousExpectation = this.expectedRevision;
    try {
      // The revision check applies to begin; edits inside are protected by the ownership token.
      this.expectedRevision = expectedRevision ?? previousExpectation;
      try {
        await super.beginTransaction(actor, title, prompt);
      } finally {
        this.expectedRevision = undefined;
      }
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
      this.expectedRevision = previousExpectation;
      this.transactionToken = undefined;
    }
  }
}
