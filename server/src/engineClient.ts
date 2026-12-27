import { SessionState, TransactionRecord } from './types.js';

export class EngineClient {
  constructor(public readonly baseUrl = process.env.AMARTRACK_ENGINE_URL || 'http://127.0.0.1:48080') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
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
      throw new Error(data?.error || `Engine HTTP ${res.status}`);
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

  newSession(body: { name?: string; tempo?: number; keyRoot?: number; keyScale?: string }) {
    return this.request<{ ok: boolean; session: SessionState }>('/api/session/new', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  loadTemplate(template: string) {
    return this.request<{ ok: boolean; session: SessionState }>('/api/session/template', {
      method: 'POST',
      body: JSON.stringify({ template }),
    });
  }

  updateSession(patch: Record<string, unknown>) {
    return this.request<{ ok: boolean; session: SessionState }>('/api/session', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  beginTransaction(actor: string, title: string, prompt = '') {
    return this.request<{ ok: boolean; transactionId: string; revisionBefore: number }>(
      '/api/transactions/begin',
      { method: 'POST', body: JSON.stringify({ actor, title, prompt }) }
    );
  }

  commitTransaction() {
    return this.request<{ ok: boolean; transaction: TransactionRecord; session: SessionState }>(
      '/api/transactions/commit',
      { method: 'POST', body: '{}' }
    );
  }

  abortTransaction() {
    return this.request<{ ok: boolean; session: SessionState }>('/api/transactions/abort', {
      method: 'POST',
      body: '{}',
    });
  }

  acceptTransaction(txId: string) {
    return this.request<{ ok: boolean; history: TransactionRecord[] }>(
      `/api/transactions/${encodeURIComponent(txId)}/accept`,
      { method: 'POST', body: '{}' }
    );
  }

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
