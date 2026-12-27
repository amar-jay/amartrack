import { create } from 'zustand';
import {
  AgentMessage,
  Clip,
  SessionState,
  Track,
  TransactionRecord,
} from '../types';
import { audioPlayer } from '../audio/AudioPlayer';

export type BottomDockTab = 'piano_roll' | 'audio_editor' | 'mixer' | 'fx_rack';
export type AuditionMode = 'live' | 'before' | 'after';

interface ProviderSettings {
  provider: 'local' | 'anthropic' | 'openai' | 'gemini' | 'openai_compatible';
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
}

interface StudioStore {
  session: SessionState | null;
  history: TransactionRecord[];
  messages: AgentMessage[];
  loading: boolean;
  engineConnected: boolean;
  isPlaying: boolean;
  isRenderingAudio: boolean;
  playheadBeat: number;
  auditionMode: AuditionMode;
  activeReviewTxId: string | null;
  showDiffOverlay: boolean;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  bottomTab: BottomDockTab;
  rightPanelTab: 'chat' | 'changes' | 'settings';
  pixelsPerBeat: number;
  snapBeats: number;
  agentBusy: boolean;
  toast: { text: string; kind: 'info' | 'success' | 'error' } | null;
  providerConfig: ProviderSettings;
  mcpSnippet: Record<string, unknown> | null;

  // Lifecycle & sync
  init: () => Promise<void>;
  refreshSession: () => Promise<void>;
  setToast: (text: string, kind?: 'info' | 'success' | 'error') => void;

  // Selection & View
  selectTrack: (trackId: string | null) => void;
  selectClip: (clipId: string | null, openEditor?: boolean) => void;
  setBottomTab: (tab: BottomDockTab) => void;
  setRightPanelTab: (tab: 'chat' | 'changes' | 'settings') => void;
  setPixelsPerBeat: (px: number) => void;
  setSnapBeats: (snap: number) => void;
  setActiveReviewTx: (txId: string | null) => void;
  setShowDiffOverlay: (show: boolean) => void;

  // Playback & A/B Audition
  togglePlay: () => Promise<void>;
  stopPlayback: () => void;
  seekBeat: (beat: number) => void;
  setAuditionMode: (mode: AuditionMode, txId?: string) => Promise<void>;
  previewNote: (trackId: string, pitch: number, velocity?: number) => void;

  // Session & Transport Mutations
  setTempo: (bpm: number) => Promise<void>;
  setKey: (keyRoot: number, keyScale: string) => Promise<void>;
  setLoop: (enabled: boolean, startBeat: number, endBeat: number) => Promise<void>;
  setMasterMix: (volumeDb: number, pan: number) => Promise<void>;
  loadTemplate: (template: string) => Promise<void>;
  newSession: (name: string, tempo: number, keyRoot: number, keyScale: string) => Promise<void>;
  saveSession: () => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;

  // Track Mutations
  addTrack: (name: string, type: 'midi' | 'drums' | 'audio', preset: string) => Promise<void>;
  updateTrack: (trackId: string, patch: Record<string, unknown>) => Promise<void>;
  deleteTrack: (trackId: string) => Promise<void>;

  // Clip Mutations
  addMidiClip: (trackId: string, name: string, startBeat: number, lengthBeats: number) => Promise<void>;
  generateAudioClip: (trackId: string, style: string, startBeat: number, bars: number) => Promise<void>;
  uploadAudioFile: (file: File, trackId?: string, startBeat?: number) => Promise<void>;
  updateClip: (clipId: string, patch: Record<string, unknown>) => Promise<void>;
  splitClipAtPlayhead: (clipId: string) => Promise<void>;
  duplicateClip: (clipId: string) => Promise<void>;
  deleteClip: (clipId: string) => Promise<void>;

  // MIDI Note Mutations
  addNote: (clipId: string, note: { pitch: number; startBeat: number; lengthBeats: number; velocity: number }) => Promise<void>;
  updateNote: (clipId: string, noteId: string, patch: Record<string, unknown>) => Promise<void>;
  deleteNotes: (clipId: string, noteIds: string[]) => Promise<void>;
  quantizeClip: (clipId: string, gridBeats: number, strength?: number) => Promise<void>;
  humanizeClip: (clipId: string) => Promise<void>;
  transposeClip: (clipId: string, semitones: number) => Promise<void>;

  // FX Plugin Mutations
  addPlugin: (trackId: string, type: string) => Promise<void>;
  updatePlugin: (trackId: string, pluginId: string, patch: Record<string, unknown>) => Promise<void>;
  removePlugin: (trackId: string, pluginId: string) => Promise<void>;

  // Markers
  addMarker: (name: string, beat: number) => Promise<void>;
  deleteMarker: (markerId: string) => Promise<void>;

  // Agent & Change Review
  sendAgentPrompt: (prompt: string) => Promise<void>;
  acceptTransaction: (txId: string) => Promise<void>;
  revertTransaction: (txId: string) => Promise<void>;
  updateProviderConfig: (cfg: {
    provider: ProviderSettings['provider'];
    apiKey?: string;
    model?: string;
    baseUrl?: string;
  }) => Promise<void>;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = await res.json();
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

function getSelectedDefaults(session: SessionState, curTrackId: string | null, curClipId: string | null) {
  let trackId = curTrackId;
  let clipId = curClipId;
  const trackExists = session.tracks.some((t) => t.id === trackId);
  if (!trackExists) {
    const firstMidi = session.tracks.find((t) => t.type !== 'audio') || session.tracks[0];
    trackId = firstMidi?.id ?? null;
  }
  const allClips: Clip[] = session.tracks.flatMap((t) => t.clips);
  if (!allClips.some((c) => c.id === clipId)) {
    const track = session.tracks.find((t) => t.id === trackId);
    clipId = track?.clips[0]?.id ?? allClips[0]?.id ?? null;
  }
  return { selectedTrackId: trackId, selectedClipId: clipId };
}

let sseSource: EventSource | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useStudioStore = create<StudioStore>((set, get) => ({
  session: null,
  history: [],
  messages: [],
  loading: true,
  engineConnected: false,
  isPlaying: false,
  isRenderingAudio: false,
  playheadBeat: 0,
  auditionMode: 'live',
  activeReviewTxId: null,
  showDiffOverlay: true,
  selectedTrackId: null,
  selectedClipId: null,
  bottomTab: 'piano_roll',
  rightPanelTab: 'chat',
  pixelsPerBeat: 48,
  snapBeats: 0.25,
  agentBusy: false,
  toast: null,
  providerConfig: { provider: 'local', model: '', baseUrl: '', hasApiKey: false },
  mcpSnippet: null,

  setToast: (text, kind = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { text, kind } });
    toastTimer = setTimeout(() => set({ toast: null }), 3500);
  },

  init: async () => {
    set({ loading: true });
    try {
      const [sessRes, msgRes, cfgRes] = await Promise.all([
        apiJson<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/session'),
        apiJson<{ messages: AgentMessage[] }>('/api/agent/messages'),
        apiJson<{ config: ProviderSettings; mcpSnippet: Record<string, unknown> }>('/api/agent/config'),
      ]);
      const defaults = getSelectedDefaults(sessRes.session, get().selectedTrackId, get().selectedClipId);
      set({
        session: sessRes.session,
        history: sessRes.history,
        messages: msgRes.messages,
        providerConfig: cfgRes.config,
        mcpSnippet: cfgRes.mcpSnippet,
        engineConnected: true,
        loading: false,
        ...defaults,
      });

      // Live SSE stream from Tracktion Engine (syncs external MCP agent edits in real time!)
      if (sseSource) sseSource.close();
      sseSource = new EventSource('/api/engine/events');
      sseSource.addEventListener('session_updated', (ev) => {
        try {
          const updated: SessionState = JSON.parse((ev as MessageEvent).data);
          const cur = get().session;
          if (!cur || updated.revision > cur.revision) {
            set({ session: updated, engineConnected: true });
            // Also refresh history if revision bumped externally (e.g. MCP agent)
            apiJson<{ history: TransactionRecord[] }>('/api/engine/history')
              .then((h) => set({ history: h.history }))
              .catch(() => {});
          }
        } catch {
          // ignore malformed event
        }
      });
    } catch (err: any) {
      set({ loading: false, engineConnected: false });
      get().setToast(err?.message || 'Failed to connect to Tracktion Engine', 'error');
    }
  },

  refreshSession: async () => {
    const res = await apiJson<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/session');
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({ session: res.session, history: res.history, engineConnected: true, ...defaults });
  },

  selectTrack: (trackId) => {
    const sess = get().session;
    const track = sess?.tracks.find((t) => t.id === trackId);
    const clipId = track?.clips[0]?.id ?? get().selectedClipId;
    set({ selectedTrackId: trackId, selectedClipId: clipId });
  },

  selectClip: (clipId, openEditor = false) => {
    const sess = get().session;
    let trackId = get().selectedTrackId;
    let foundClip: Clip | undefined;
    if (sess && clipId) {
      for (const t of sess.tracks) {
        const c = t.clips.find((cl) => cl.id === clipId);
        if (c) {
          trackId = t.id;
          foundClip = c;
          break;
        }
      }
    }
    const nextTab = openEditor && foundClip
      ? foundClip.type === 'audio'
        ? 'audio_editor'
        : 'piano_roll'
      : get().bottomTab;
    set({ selectedClipId: clipId, selectedTrackId: trackId, bottomTab: nextTab });
  },

  setBottomTab: (tab) => set({ bottomTab: tab }),
  setRightPanelTab: (tab) => set({ rightPanelTab: tab }),
  setPixelsPerBeat: (px) => set({ pixelsPerBeat: Math.max(20, Math.min(120, px)) }),
  setSnapBeats: (snap) => set({ snapBeats: snap }),
  setActiveReviewTx: (txId) => set({ activeReviewTxId: txId, auditionMode: txId ? 'after' : 'live' }),
  setShowDiffOverlay: (show) => set({ showDiffOverlay: show }),

  togglePlay: async () => {
    const state = get();
    if (state.isPlaying) {
      audioPlayer.stop();
      set({ isPlaying: false });
      return;
    }
    const sess = state.session;
    if (!sess) return;

    let url = `/api/engine/audio/mix?rev=${sess.audioRevision}`;
    let cacheKey = `mix:${sess.audioRevision}`;
    if (state.auditionMode !== 'live' && state.activeReviewTxId) {
      url = `/api/engine/audio/transactions/${encodeURIComponent(state.activeReviewTxId)}/${state.auditionMode}`;
      cacheKey = `tx:${state.activeReviewTxId}:${state.auditionMode}`;
    }

    set({ isRenderingAudio: true });
    try {
      await audioPlayer.play({
        url,
        cacheKey,
        startBeat: state.playheadBeat,
        bpm: sess.tempo,
        loopEnabled: sess.loopEnabled,
        loopStartBeat: sess.loopStartBeat,
        loopEndBeat: sess.loopEndBeat,
        onBeat: (beat) => set({ playheadBeat: beat }),
        onStop: () => set({ isPlaying: false }),
      });
      set({ isPlaying: true, isRenderingAudio: false });
    } catch (err: any) {
      set({ isPlaying: false, isRenderingAudio: false });
      get().setToast(`Playback error: ${err?.message || err}`, 'error');
    }
  },

  stopPlayback: () => {
    audioPlayer.stop();
    set({ isPlaying: false, playheadBeat: get().session?.loopStartBeat ?? 0 });
  },

  seekBeat: (beat) => {
    const clamped = Math.max(0, beat);
    set({ playheadBeat: clamped });
    if (get().isPlaying) {
      // Restart cleanly from new playhead position
      audioPlayer.stop();
      set({ isPlaying: false });
      get().togglePlay();
    }
  },

  setAuditionMode: async (mode, txId) => {
    const targetTxId = txId ?? get().activeReviewTxId;
    set({ auditionMode: mode, activeReviewTxId: targetTxId });
    const wasPlaying = get().isPlaying;
    const currentBeat = audioPlayer.isPlaying() ? audioPlayer.getCurrentBeat() : get().playheadBeat;
    if (wasPlaying) {
      audioPlayer.stop();
      set({ isPlaying: false, playheadBeat: currentBeat });
      await get().togglePlay();
    }
  },

  previewNote: (trackId, pitch, velocity = 100) => {
    audioPlayer.previewNote(trackId, pitch, velocity);
  },

  // Helper wrapper for session mutations that refreshes state + history
  setTempo: async (bpm) => {
    const res = await apiJson<{ session: SessionState }>('/api/engine/session', {
      method: 'PATCH',
      body: JSON.stringify({ tempo: bpm, actor: 'musician' }),
    });
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
  },

  setKey: async (keyRoot, keyScale) => {
    const res = await apiJson<{ session: SessionState }>('/api/engine/session', {
      method: 'PATCH',
      body: JSON.stringify({ keyRoot, keyScale, actor: 'musician' }),
    });
    set({ session: res.session });
  },

  setLoop: async (enabled, startBeat, endBeat) => {
    const res = await apiJson<{ session: SessionState }>('/api/engine/session', {
      method: 'PATCH',
      body: JSON.stringify({ loopEnabled: enabled, loopStartBeat: startBeat, loopEndBeat: endBeat }),
    });
    set({ session: res.session });
  },

  setMasterMix: async (volumeDb, pan) => {
    const res = await apiJson<{ session: SessionState }>('/api/engine/session', {
      method: 'PATCH',
      body: JSON.stringify({ masterVolumeDb: volumeDb, masterPan: pan, actor: 'musician' }),
    });
    set({ session: res.session });
  },

  loadTemplate: async (template) => {
    audioPlayer.stop();
    set({ isPlaying: false, playheadBeat: 0, activeReviewTxId: null, auditionMode: 'live' });
    const res = await apiJson<{ session: SessionState }>('/api/engine/session/template', {
      method: 'POST',
      body: JSON.stringify({ template }),
    });
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    const defaults = getSelectedDefaults(res.session, null, null);
    set({ session: res.session, history: hist.history, ...defaults });
    get().setToast(`Loaded template: ${res.session.name}`, 'success');
  },

  newSession: async (name, tempo, keyRoot, keyScale) => {
    audioPlayer.stop();
    set({ isPlaying: false, playheadBeat: 0, activeReviewTxId: null, auditionMode: 'live' });
    const res = await apiJson<{ session: SessionState }>('/api/engine/session/new', {
      method: 'POST',
      body: JSON.stringify({ name, tempo, keyRoot, keyScale }),
    });
    set({ session: res.session, history: [], selectedTrackId: null, selectedClipId: null });
    get().setToast(`Created session "${name}"`, 'success');
  },

  saveSession: async () => {
    const res = await apiJson<{ filePath: string; session: SessionState }>('/api/engine/session/save', {
      method: 'POST',
      body: '{}',
    });
    set({ session: res.session });
    get().setToast(`Saved .tracktionedit to ${res.filePath.split('/').pop()}`, 'success');
  },

  undo: async () => {
    const res = await apiJson<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/undo', {
      method: 'POST',
      body: '{}',
    });
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({ session: res.session, history: res.history, auditionMode: 'live', ...defaults });
    get().setToast('Undid last change', 'info');
  },

  redo: async () => {
    const res = await apiJson<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/redo', {
      method: 'POST',
      body: '{}',
    });
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({ session: res.session, history: res.history, auditionMode: 'live', ...defaults });
    get().setToast('Redid change', 'info');
  },

  addTrack: async (name, type, preset) => {
    const res = await apiJson<{ track: Track; session: SessionState }>('/api/engine/tracks', {
      method: 'POST',
      body: JSON.stringify({ name, type, instrumentPreset: preset, actor: 'musician' }),
    });
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history, selectedTrackId: res.track.id });
  },

  updateTrack: async (trackId, patch) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/tracks/${encodeURIComponent(trackId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, actor: 'musician' }),
    });
    set({ session: res.session });
  },

  deleteTrack: async (trackId) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/tracks/${encodeURIComponent(trackId)}?actor=musician`, {
      method: 'DELETE',
    });
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({ session: res.session, history: hist.history, ...defaults });
  },

  addMidiClip: async (trackId, name, startBeat, lengthBeats) => {
    const res = await apiJson<{ clip: Clip; session: SessionState }>(
      `/api/engine/tracks/${encodeURIComponent(trackId)}/clips/midi`,
      {
        method: 'POST',
        body: JSON.stringify({ name, startBeat, lengthBeats, notes: [], actor: 'musician' }),
      }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({
      session: res.session,
      history: hist.history,
      selectedTrackId: trackId,
      selectedClipId: res.clip.id,
      bottomTab: 'piano_roll',
    });
  },

  generateAudioClip: async (trackId, style, startBeat, bars) => {
    const res = await apiJson<{ clip: Clip; session: SessionState }>(
      `/api/engine/tracks/${encodeURIComponent(trackId)}/clips/audio`,
      {
        method: 'POST',
        body: JSON.stringify({ generateStyle: style, startBeat, bars, actor: 'musician' }),
      }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({
      session: res.session,
      history: hist.history,
      selectedTrackId: trackId,
      selectedClipId: res.clip.id,
      bottomTab: 'audio_editor',
    });
    get().setToast(`Generated audio clip: ${res.clip.name}`, 'success');
  },

  uploadAudioFile: async (file, trackId, startBeat = 0) => {
    const fd = new FormData();
    fd.append('file', file);
    if (trackId) fd.append('trackId', trackId);
    fd.append('startBeat', String(startBeat));
    fd.append('name', file.name.replace(/\.[^.]+$/, ''));

    const res = await fetch('/api/audio/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      get().setToast(data.error || 'Upload failed', 'error');
      return;
    }
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({
      session: data.session,
      history: hist.history,
      selectedClipId: data.clip?.id ?? get().selectedClipId,
      bottomTab: 'audio_editor',
    });
    get().setToast(`Imported audio "${file.name}" into Tracktion Engine`, 'success');
  },

  updateClip: async (clipId, patch) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/clips/${encodeURIComponent(clipId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, actor: 'musician' }),
    });
    set({ session: res.session });
  },

  splitClipAtPlayhead: async (clipId) => {
    const beat = get().playheadBeat;
    try {
      const res = await apiJson<{ session: SessionState }>(`/api/engine/clips/${encodeURIComponent(clipId)}/split`, {
        method: 'POST',
        body: JSON.stringify({ splitBeat: beat, actor: 'musician' }),
      });
      const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
      set({ session: res.session, history: hist.history });
      get().setToast(`Split clip at beat ${beat.toFixed(2)}`, 'success');
    } catch (err: any) {
      get().setToast(err?.message || 'Move playhead inside the clip to split', 'error');
    }
  },

  duplicateClip: async (clipId) => {
    const res = await apiJson<{ clip: Clip; session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/duplicate`,
      { method: 'POST', body: JSON.stringify({ actor: 'musician' }) }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history, selectedClipId: res.clip.id });
  },

  deleteClip: async (clipId) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/clips/${encodeURIComponent(clipId)}?actor=musician`, {
      method: 'DELETE',
    });
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({ session: res.session, history: hist.history, ...defaults });
  },

  addNote: async (clipId, note) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/clips/${encodeURIComponent(clipId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ notes: [note], actor: 'musician' }),
    });
    set({ session: res.session });
  },

  updateNote: async (clipId, noteId, patch) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/notes/${encodeURIComponent(noteId)}`,
      { method: 'PATCH', body: JSON.stringify({ ...patch, actor: 'musician' }) }
    );
    set({ session: res.session });
  },

  deleteNotes: async (clipId, noteIds) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/notes/delete`,
      { method: 'POST', body: JSON.stringify({ noteIds, actor: 'musician' }) }
    );
    set({ session: res.session });
  },

  quantizeClip: async (clipId, gridBeats, strength = 1.0) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/quantize`,
      { method: 'POST', body: JSON.stringify({ gridBeats, strength, actor: 'musician' }) }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
    get().setToast('Quantized MIDI clip', 'success');
  },

  humanizeClip: async (clipId) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/humanize`,
      { method: 'POST', body: JSON.stringify({ timingBeats: 0.03, velocityRange: 12, actor: 'musician' }) }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
    get().setToast('Humanized MIDI timing & velocity', 'success');
  },

  transposeClip: async (clipId, semitones) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/clips/${encodeURIComponent(clipId)}/transpose`,
      { method: 'POST', body: JSON.stringify({ semitones, actor: 'musician' }) }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
    get().setToast(`Transposed ${semitones > 0 ? '+' : ''}${semitones} semitones`, 'info');
  },

  addPlugin: async (trackId, type) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/tracks/${encodeURIComponent(trackId)}/plugins`,
      { method: 'POST', body: JSON.stringify({ type, actor: 'musician' }) }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
    get().setToast(`Inserted ${type} plugin`, 'success');
  },

  updatePlugin: async (trackId, pluginId, patch) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/tracks/${encodeURIComponent(trackId)}/plugins/${encodeURIComponent(pluginId)}`,
      { method: 'PATCH', body: JSON.stringify({ ...patch, actor: 'musician' }) }
    );
    set({ session: res.session });
  },

  removePlugin: async (trackId, pluginId) => {
    const res = await apiJson<{ session: SessionState }>(
      `/api/engine/tracks/${encodeURIComponent(trackId)}/plugins/${encodeURIComponent(pluginId)}?actor=musician`,
      { method: 'DELETE' }
    );
    const hist = await apiJson<{ history: TransactionRecord[] }>('/api/engine/history');
    set({ session: res.session, history: hist.history });
  },

  addMarker: async (name, beat) => {
    const res = await apiJson<{ session: SessionState }>('/api/engine/markers', {
      method: 'POST',
      body: JSON.stringify({ name, beat, actor: 'musician' }),
    });
    set({ session: res.session });
  },

  deleteMarker: async (markerId) => {
    const res = await apiJson<{ session: SessionState }>(`/api/engine/markers/${encodeURIComponent(markerId)}?actor=musician`, {
      method: 'DELETE',
    });
    set({ session: res.session });
  },

  sendAgentPrompt: async (prompt) => {
    const trimmed = prompt.trim();
    if (!trimmed || get().agentBusy) return;

    const optimisticUser: AgentMessage = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    set({ agentBusy: true, messages: [...get().messages, optimisticUser] });

    try {
      const res = await apiJson<{
        message: AgentMessage;
        transaction: TransactionRecord | null;
        session: SessionState;
        history: TransactionRecord[];
      }>('/api/agent/chat', {
        method: 'POST',
        body: JSON.stringify({ prompt: trimmed }),
      });

      const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
      // Automatically focus newly created/modified clip so the musician immediately sees the diff!
      let focusClipId = defaults.selectedClipId;
      let focusTrackId = defaults.selectedTrackId;
      if (res.transaction) {
        const firstAdded = res.transaction.diff.clipsAdded[0];
        const firstMod = res.transaction.diff.clipsModified[0];
        if (firstMod) {
          focusClipId = firstMod.clipId;
          focusTrackId = firstMod.trackId;
        } else if (firstAdded) {
          focusClipId = firstAdded.clipId;
          focusTrackId = firstAdded.trackId;
        }
      }

      set({
        agentBusy: false,
        session: res.session,
        history: res.history,
        messages: [...get().messages, res.message],
        activeReviewTxId: res.transaction?.id ?? get().activeReviewTxId,
        auditionMode: res.transaction ? 'after' : 'live',
        showDiffOverlay: true,
        selectedClipId: focusClipId,
        selectedTrackId: focusTrackId,
      });

      if (res.transaction) {
        get().setToast(`Agent applied: ${res.transaction.summary} — Ready for A/B review`, 'success');
      }
    } catch (err: any) {
      set({ agentBusy: false });
      get().setToast(err?.message || 'Agent request failed', 'error');
    }
  },

  acceptTransaction: async (txId) => {
    const res = await apiJson<{ history: TransactionRecord[] }>(
      `/api/engine/transactions/${encodeURIComponent(txId)}/accept`,
      { method: 'POST', body: '{}' }
    );
    set({
      history: res.history,
      activeReviewTxId: get().activeReviewTxId === txId ? null : get().activeReviewTxId,
      auditionMode: 'live',
    });
    get().setToast('Kept agent changes', 'success');
  },

  revertTransaction: async (txId) => {
    audioPlayer.stop();
    const res = await apiJson<{ session: SessionState; history: TransactionRecord[] }>(
      `/api/engine/transactions/${encodeURIComponent(txId)}/revert`,
      { method: 'POST', body: '{}' }
    );
    const defaults = getSelectedDefaults(res.session, get().selectedTrackId, get().selectedClipId);
    set({
      isPlaying: false,
      session: res.session,
      history: res.history,
      activeReviewTxId: null,
      auditionMode: 'live',
      ...defaults,
    });
    get().setToast('Reverted agent changes cleanly', 'info');
  },

  updateProviderConfig: async (cfg) => {
    await apiJson('/api/agent/config', {
      method: 'POST',
      body: JSON.stringify(cfg),
    });
    const refreshed = await apiJson<{ config: ProviderSettings }>('/api/agent/config');
    set({ providerConfig: refreshed.config });
    get().setToast(`Agent provider set to ${refreshed.config.provider}`, 'success');
  },
}));
