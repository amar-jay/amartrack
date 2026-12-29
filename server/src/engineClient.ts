import { SessionState, TransactionRecord } from './types.js';

export interface SessionStatus {
  sessionId: string;
  sessionName: string;
  filePath: string;
  revision: number;
  dirty: boolean;
  lock: { transactionId: string; title: string; actor: string } | null;
  autosavePath: string;
}

export class EngineError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number, readonly details?: unknown) {
    super(message);
    this.name = 'EngineError';
  }
}

export class EngineClient {
  /** Ownership token of the transaction this client began; sent with every write. */
  transactionToken: string | undefined;
  /** When set, writes are rejected by the engine unless the session is at this revision. */
  expectedRevision: number | undefined;
  /** When true, writes are simulated by the engine and the session is left unchanged. */
  dryRun = false;
  /** Opt-in compact write responses: {ok, revision, …result} without the full session. */
  compact = false;

  constructor(public readonly baseUrl = process.env.AMARTRACK_ENGINE_URL || 'http://127.0.0.1:48080') {}

  protected writeHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.transactionToken) headers['X-Amartrack-Transaction'] = this.transactionToken;
    if (this.expectedRevision !== undefined) headers['X-Amartrack-Expected-Revision'] = String(this.expectedRevision);
    if (this.dryRun) headers['X-Amartrack-Dry-Run'] = 'true';
    if (this.compact) headers['X-Amartrack-Compact'] = '1';
    return headers;
  }

  /** Everything the engine reported besides ok/error/code (e.g. status, conflicts, plan) goes in details. */
  protected static failure(data: any, fallback: string, status: number) {
    const { ok: _ok, error: _error, code: _code, ...details } = (data && typeof data === 'object') ? data : {} as Record<string, unknown>;
    return new EngineError(data?.error || fallback, data?.code, status, Object.keys(details).length ? details : undefined);
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...this.writeHeaders(),
        ...(init?.headers || {}),
      },
    });
    const text = await res.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Engine returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
    }
    if (!res.ok || data?.ok === false) {
      throw EngineClient.failure(data, `Engine HTTP ${res.status}`, res.status);
    }
    return data as T;
  }

  health() {
    return this.request<{ ok: boolean; engine: string; status: string }>('/api/health');
  }

  getSession() {
    return this.request<{ ok: boolean; session: SessionState; history: TransactionRecord[] }>('/api/session');
  }

  getHistory() {
    return this.request<{ ok: boolean; history: TransactionRecord[] }>('/api/history');
  }

  newSession(body: { name?: string; tempo?: number; keyRoot?: number; keyScale?: string; force?: boolean }) {
    return this.request<{ ok: boolean; session: SessionState; backupPath?: string }>('/api/session/new', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  loadTemplate(template: string, options: { force?: boolean } = {}) {
    return this.request<{ ok: boolean; session: SessionState; backupPath?: string }>('/api/session/template', {
      method: 'POST',
      body: JSON.stringify({ template, ...options }),
    });
  }

  updateSession(patch: Record<string, unknown>) {
    return this.request<{ ok: boolean; session: SessionState }>('/api/session', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async beginTransaction(actor: string, title: string, prompt = '') {
    const begun = await this.request<{ ok: boolean; transactionId: string; transactionToken?: string; revisionBefore: number }>(
      '/api/transactions/begin',
      { method: 'POST', body: JSON.stringify({ actor, title, prompt }) }
    );
    this.transactionToken = begun.transactionToken;
    return begun;
  }

  async commitTransaction() {
    const committed = await this.request<{ ok: boolean; transaction: TransactionRecord; session: SessionState }>(
      '/api/transactions/commit',
      { method: 'POST', body: '{}' }
    );
    this.transactionToken = undefined;
    return committed;
  }

  async abortTransaction(options: { force?: boolean } = {}) {
    const aborted = await this.request<{ ok: boolean; session: SessionState }>('/api/transactions/abort', {
      method: 'POST',
      body: JSON.stringify(options),
    });
    this.transactionToken = undefined;
    return aborted;
  }

  schemas() {
    return this.request<{ ok: boolean; schemas: Record<string, unknown> }>('/api/schema');
  }

  sessionStatus() {
    return this.request<{ ok: boolean; status: SessionStatus }>('/api/session/status');
  }

  acceptTransaction(txId: string) {
    return this.request<{ ok: boolean; history: TransactionRecord[] }>(
      `/api/transactions/${encodeURIComponent(txId)}/accept`,
      { method: 'POST', body: '{}' }
    );
  }

  /** Selective revert. With dryRun set on the client, returns the plan without changing anything. */
  revertTransaction(txId: string) {
    return this.request<{ ok: boolean; session: SessionState; history: TransactionRecord[] }>(
      `/api/transactions/${encodeURIComponent(txId)}/revert`,
      { method: 'POST', body: '{}' }
    );
  }

  undo() {
    return this.request<{ ok: boolean; session: SessionState; history: TransactionRecord[] }>('/api/undo', {
      method: 'POST',
      body: '{}',
    });
  }

  redo() {
    return this.request<{ ok: boolean; session: SessionState; history: TransactionRecord[] }>('/api/redo', {
      method: 'POST',
      body: '{}',
    });
  }

  addTrack(body: { name: string; type?: string; instrumentPreset?: string; color?: string; actor?: string }) {
    return this.request<{ ok: boolean; track: any; session: SessionState }>('/api/tracks', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  updateTrack(trackId: string, patch: Record<string, unknown>) {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  }

  deleteTrack(trackId: string, actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}?actor=${encodeURIComponent(actor)}`,
      { method: 'DELETE' }
    );
  }

  addMidiClip(
    trackId: string,
    body: { name: string; startBeat: number; lengthBeats: number; notes?: any[]; actor?: string }
  ) {
    return this.request<{ ok: boolean; clip: any; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}/clips/midi`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  addAudioClip(
    trackId: string,
    body: {
      name?: string;
      sourceFile?: string;
      generateStyle?: string;
      startBeat: number;
      lengthBeats?: number;
      bars?: number;
      actor?: string;
      /** Region fields, applied atomically with creation. */
      offsetSeconds?: number;
      sourceStartSeconds?: number;
      sourceEndSeconds?: number;
      gainDb?: number;
      fadeInBeats?: number;
      fadeOutBeats?: number;
      pitchSemitones?: number;
      speedRatio?: number;
      reverse?: boolean;
      muted?: boolean;
    }
  ) {
    return this.request<{ ok: boolean; clip: any; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}/clips/audio`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  updateClip(clipId: string, patch: Record<string, unknown>) {
    return this.request<{ ok: boolean; clip: any; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  }

  splitClip(clipId: string, splitBeat: number, actor = 'agent') {
    return this.request<{ ok: boolean; rightClip: any; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/split`,
      { method: 'POST', body: JSON.stringify({ splitBeat, actor }) }
    );
  }

  duplicateClip(clipId: string, targetStartBeat = -1, actor = 'agent') {
    return this.request<{ ok: boolean; clip: any; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/duplicate`,
      { method: 'POST', body: JSON.stringify({ targetStartBeat, actor }) }
    );
  }

  deleteClip(clipId: string, actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}?actor=${encodeURIComponent(actor)}`,
      { method: 'DELETE' }
    );
  }

  addNotes(clipId: string, notes: any[], actor = 'agent') {
    return this.request<{ ok: boolean; noteIds: string[]; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/notes`,
      { method: 'POST', body: JSON.stringify({ notes, actor }) }
    );
  }

  replaceClipNotes(clipId: string, notes: any[], actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/notes`,
      { method: 'PUT', body: JSON.stringify({ notes, actor }) }
    );
  }

  quantizeClip(clipId: string, gridBeats = 0.25, strength = 1.0, actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/quantize`,
      { method: 'POST', body: JSON.stringify({ gridBeats, strength, actor }) }
    );
  }

  humanizeClip(clipId: string, timingBeats = 0.03, velocityRange = 12, actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/humanize`,
      { method: 'POST', body: JSON.stringify({ timingBeats, velocityRange, actor }) }
    );
  }

  transposeClip(clipId: string, semitones: number, actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>(
      `/api/clips/${encodeURIComponent(clipId)}/transpose`,
      { method: 'POST', body: JSON.stringify({ semitones, actor }) }
    );
  }

  addPlugin(trackId: string, type: string, actor = 'agent') {
    return this.request<{ ok: boolean; plugin: any; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}/plugins`,
      { method: 'POST', body: JSON.stringify({ type, actor }) }
    );
  }

  updatePlugin(trackId: string, pluginId: string, patch: Record<string, unknown>) {
    return this.request<{ ok: boolean; plugin: any; session: SessionState }>(
      `/api/tracks/${encodeURIComponent(trackId)}/plugins/${encodeURIComponent(pluginId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  }

  addMarker(name: string, beat: number, color = '#f59e0b', actor = 'agent') {
    return this.request<{ ok: boolean; session: SessionState }>('/api/markers', {
      method: 'POST',
      body: JSON.stringify({ name, beat, color, actor }),
    });
  }
}
