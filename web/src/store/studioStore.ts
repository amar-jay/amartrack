import type { ReactNode } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { Clip, MidiNote, SavedSessionInfo, SessionState, Track, TransactionRecord } from '../types';
import { audioPlayer, PlayOptions } from '../audio/AudioPlayer';
import { useSettings } from './settingsStore';
import { findClip, primaryClip, touchedRange } from '../lib/diff';
import { barRangeLabel } from '../lib/format';

export type DockTab = 'editor' | 'mixer' | 'devices';
export type AuditionMode = 'live' | 'before' | 'after';
export type FocusArea = 'arrangement' | 'editor' | 'none';
export type Connection = 'connecting' | 'online' | 'offline';
export type SettingsSection = 'appearance' | 'editing' | 'recording' | 'agent' | 'shortcuts' | 'about';

export interface Toast {
  id: number;
  text: string;
  detail?: string;
  kind: 'info' | 'success' | 'error' | 'agent';
  action?: { label: string; run: () => void };
}

export interface MenuItem {
  label?: string;
  hint?: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  onSelect?: () => void;
}

export interface PromptDialog {
  title: string;
  label: string;
  initial: string;
  confirm: string;
  onSubmit: (value: string) => void;
}

export interface AgentPresence {
  status: 'idle' | 'editing';
  /** External revisions observed in the current burst of activity. */
  edits: number;
  lastActivity: number | null;
  /** Whether any agent activity has been seen in this session. */
  seen: boolean;
}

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
  /** Changes the agent made for this cue (cue-done --transaction). */
  transactionIds?: string[];
}

/** A spot the musician marked: a range on one track, or on the whole song when trackId is null. */
export interface Mark {
  trackId: string | null;
  start: number;
  end: number;
}

/** The engine's session status: revision, unsaved changes, and the agent's transaction lock. */
export interface EngineStatus {
  revision: number;
  dirty: boolean;
  lock: { transactionId: string; title: string; actor: string } | null;
  filePath?: string;
}

type NoteInput = Omit<MidiNote, 'id'> & { id?: string };

interface StudioStore {
  session: SessionState | null;
  history: TransactionRecord[];
  savedSessions: SavedSessionInfo[];
  connection: Connection;
  loading: boolean;

  isPlaying: boolean;
  isRendering: boolean;
  playheadBeat: number;
  playStartBeat: number;

  auditionMode: AuditionMode;
  reviewTxId: string | null;
  agent: AgentPresence;
  /** Null until the engine reports status (older engines never do). */
  engineStatus: EngineStatus | null;

  selectedTrackId: string | null;
  selectedClipId: string | null;
  selectedNoteIds: string[];
  focusArea: FocusArea;
  dockTab: DockTab;
  railTab: 'cues' | 'review' | 'history';
  cues: Cue[];
  mark: Mark | null;
  recording: boolean;

  settingsOpen: boolean;
  settingsSection: SettingsSection;
  toasts: Toast[];
  contextMenu: { x: number; y: number; items: MenuItem[] } | null;
  prompt: PromptDialog | null;
  revertDialog: RevertDialog | null;
  newSessionOpen: boolean;

  // Lifecycle
  init: () => Promise<void>;
  refreshSession: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  fetchSavedSessions: () => Promise<void>;

  // UI
  toast: (text: string, kind?: Toast['kind'], opts?: { detail?: string; action?: Toast['action'] }) => void;
  dismissToast: (id: number) => void;
  openContextMenu: (x: number, y: number, items: MenuItem[]) => void;
  closeContextMenu: () => void;
  openPrompt: (p: PromptDialog) => void;
  closePrompt: () => void;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  setNewSessionOpen: (open: boolean) => void;
  setDockTab: (tab: DockTab) => void;
  setRailTab: (tab: 'cues' | 'review' | 'history') => void;
  setMark: (mark: Mark | null) => void;
  fetchCues: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  addCue: (cue: Partial<Cue> & { text: string }) => Promise<void>;
  updateCue: (id: string, patch: Partial<Cue>) => Promise<void>;
  deleteCue: (id: string) => Promise<void>;
  setRecording: (v: boolean) => void;
  setFocusArea: (area: FocusArea) => void;

  // Selection
  selectTrack: (trackId: string | null) => void;
  selectClip: (clipId: string | null, opts?: { openEditor?: boolean }) => void;
  setSelectedNotes: (ids: string[]) => void;

  // Transport
  togglePlay: () => Promise<void>;
  play: (fromBeat?: number) => Promise<void>;
  stop: () => void;
  seek: (beat: number) => void;
  returnToStart: () => void;
  previewNote: (trackId: string, pitch: number, velocity?: number) => void;

  // Review
  focusReview: (txId: string | null) => void;
  setAuditionMode: (mode: AuditionMode, txId?: string) => Promise<void>;
  auditionTransaction: (txId: string, mode: 'before' | 'after') => Promise<void>;
  loopTransaction: (txId: string) => Promise<void>;
  acceptTransaction: (txId: string) => Promise<void>;
  revertTransaction: (txId: string) => Promise<void>;
  /** Revert with a preview: latest change reverts directly, older ones show the engine's dry-run plan first. */
  requestRevert: (txId: string) => Promise<void>;
  closeRevertDialog: () => void;

  // Session
  setTempo: (bpm: number) => Promise<void>;
  setTimeSignature: (n: number, d: number) => Promise<void>;
  setKey: (root: number, scale: string) => Promise<void>;
  setLoop: (enabled: boolean, start: number, end: number) => Promise<void>;
  toggleLoop: () => Promise<void>;
  setMasterMix: (volumeDb: number, pan: number) => Promise<void>;
  loadTemplate: (template: string) => Promise<void>;
  loadSavedSession: (filePath: string) => Promise<void>;
  newSession: (name: string, tempo: number, keyRoot: number, keyScale: string) => Promise<void>;
  saveSession: () => Promise<void>;
  exportMix: () => void;
  /** Collect the session and all its audio into a zip and download it. */
  exportBundle: () => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;

  // Tracks
  addTrack: (name: string, type: 'midi' | 'drums' | 'audio' | 'bus', preset: string) => Promise<void>;
  updateTrack: (trackId: string, patch: Partial<Track> & Record<string, unknown>) => Promise<void>;
  deleteTrack: (trackId: string) => Promise<void>;

  // Clips
  addMidiClip: (trackId: string, name: string, startBeat: number, lengthBeats: number) => Promise<void>;
  uploadAudioFile: (file: File, trackId?: string, startBeat?: number) => Promise<void>;
  updateClip: (clipId: string, patch: Record<string, unknown>) => Promise<boolean>;
  splitClip: (clipId: string, beat?: number) => Promise<void>;
  duplicateClip: (clipId: string) => Promise<void>;
  deleteClip: (clipId: string) => Promise<void>;

  // Notes
  addNotes: (clipId: string, notes: NoteInput[]) => Promise<string[]>;
  updateNote: (clipId: string, noteId: string, patch: Partial<MidiNote>) => Promise<void>;
  replaceNotes: (clipId: string, notes: NoteInput[], reselect?: NoteInput[]) => Promise<void>;
  deleteNotes: (clipId: string, noteIds: string[]) => Promise<void>;
  quantizeClip: (clipId: string, grid: number, strength?: number) => Promise<void>;
  humanizeClip: (clipId: string) => Promise<void>;
  transposeClip: (clipId: string, semitones: number) => Promise<void>;

  // Devices
  addPlugin: (trackId: string, type: string) => Promise<void>;
  updatePlugin: (trackId: string, pluginId: string, patch: Record<string, unknown>) => Promise<void>;
  removePlugin: (trackId: string, pluginId: string) => Promise<void>;
  /** Send a track to a bus track (post-fader unless preFader). */
  addSend: (trackId: string, busTrackId: string, levelDb?: number, preFader?: boolean) => Promise<void>;

  // Markers
  addMarker: (name: string, beat: number) => Promise<void>;
  deleteMarker: (markerId: string) => Promise<void>;
}

export interface RevertEntity {
  kind?: string;
  name?: string;
  pitch?: number;
  startBeat?: number;
  [key: string]: unknown;
}
export interface RevertPlanItem {
  id: string;
  action: 'delete' | 'recreate' | 'restore';
  entity?: RevertEntity | null;
  from?: RevertEntity | null;
  to?: RevertEntity | unknown;
}
export interface RevertConflict {
  id: string;
  kind: string;
  reason: string;
  before?: unknown;
  after?: unknown;
  current?: unknown;
  changedBy: { id: string; title: string; actor: string }[];
}
export interface RevertDialog {
  txId: string;
  title: string;
  phase: 'loading' | 'plan' | 'conflict' | 'error';
  plan?: RevertPlanItem[];
  conflicts?: RevertConflict[];
  error?: string;
}

class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly body?: Record<string, unknown>) {
    super(message);
  }
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body instanceof FormData ? init.headers : { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(`Engine returned an unreadable response (${res.status})`);
  }
  const obj = data as { ok?: boolean; error?: string; code?: string };
  if (!res.ok || obj?.ok === false)
    throw new ApiError(obj?.error || `Request failed (${res.status})`, obj?.code, obj as Record<string, unknown>);
  return data as T;
}

const enc = encodeURIComponent;
const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

function defaultSelection(session: SessionState, trackId: string | null, clipId: string | null) {
  const tracks = session.tracks;
  const track = tracks.find((t) => t.id === trackId) ?? tracks.find((t) => t.clips.length) ?? tracks[0];
  const allClips = tracks.flatMap((t) => t.clips);
  const clip = allClips.find((c) => c.id === clipId) ?? track?.clips[0] ?? allClips[0];
  return { selectedTrackId: track?.id ?? null, selectedClipId: clip?.id ?? null };
}

/** The passage render of a transaction, when one exists and covers what is being played. */
function passageCovers(tx: TransactionRecord, beat: number, session: SessionState | null) {
  const a = tx.audition;
  if (!a || a.scope !== 'passage' || !a.passageAvailable) return false;
  if (session?.loopEnabled) return session.loopStartBeat >= a.startBeat && session.loopEndBeat <= a.endBeat;
  return beat >= a.startBeat && beat < a.endBeat;
}

/**
 * A/B audio for a transaction. Uses the passage render (only the changed bars, starting
 * at audition.startBeat) when it covers the playhead or loop, else the full-song render
 * (from beat 0, rendered on demand). Both are aligned to song time via fileStartSec.
 */
function txAudio(tx: TransactionRecord | undefined | null, mode: 'before' | 'after', beat = 0, session: SessionState | null = null) {
  if (!tx) return null;
  if (mode === 'before' && !tx.hasBeforeAudio) return null;
  if (mode === 'after' && !tx.hasAfterAudio) return null;
  const base = `/api/engine/audio/transactions/${enc(tx.id)}/${mode}`;
  if (passageCovers(tx, beat, session)) {
    return { url: `${base}?scope=passage`, key: `tx:${tx.id}:${mode}:passage`, fileStartSec: tx.audition![mode].startSeconds };
  }
  return { url: base, key: `tx:${tx.id}:${mode}`, fileStartSec: 0 };
}

// Module-level coordination state
let sse: EventSource | null = null;
let localPending = 0;
const ownRevisions = new Set<number>();
let toastSeq = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let historyTimer: ReturnType<typeof setTimeout> | null = null;
let hotSwapTimer: ReturnType<typeof setTimeout> | null = null;
const knownTx = new Map<string, string>(); // id -> status

function rememberOwn(rev: number | undefined) {
  if (typeof rev !== 'number') return;
  ownRevisions.add(rev);
  if (ownRevisions.size > 400) {
    const first = ownRevisions.values().next().value;
    if (first !== undefined) ownRevisions.delete(first);
  }
}

export const useStudioStore = create<StudioStore>((set, get) => {
  // ---------------------------------------------------------------- playback
  const currentSource = (beat: number) => {
    const s = get();
    if (s.auditionMode !== 'live' && s.reviewTxId) {
      const a = txAudio(s.history.find((h) => h.id === s.reviewTxId), s.auditionMode, beat, s.session);
      if (a) return a;
    }
    const rev = s.session?.audioRevision ?? 0;
    return { url: `/api/engine/audio/mix?rev=${rev}`, key: `mix:${rev}`, fileStartSec: 0 };
  };

  const playOptions = (startBeat: number): PlayOptions | null => {
    const s = get();
    if (!s.session) return null;
    const src = currentSource(startBeat);
    return {
      url: src.url,
      cacheKey: src.key,
      fileStartSec: src.fileStartSec,
      startBeat,
      bpm: s.session.tempo,
      loopEnabled: s.session.loopEnabled,
      loopStartBeat: s.session.loopStartBeat,
      loopEndBeat: s.session.loopEndBeat,
      onBeat: (beat) => set({ playheadBeat: beat }),
      onStop: () => set({ isPlaying: false }),
    };
  };

  const hotSwap = async () => {
    const s = get();
    if (!s.isPlaying) return;
    const opts = playOptions(audioPlayer.getCurrentBeat());
    if (!opts) return;
    set({ isRendering: !audioPlayer.isCached(opts.cacheKey) });
    try {
      await audioPlayer.hotSwap(opts);
    } catch (err) {
      get().toast('Could not load audio', 'error', { detail: (err as Error).message });
    } finally {
      set({ isRendering: false });
    }
  };

  const scheduleLiveHotSwap = (prevAudioRev: number | undefined, next: SessionState) => {
    const s = get();
    if (!s.isPlaying || s.auditionMode !== 'live') return;
    if (prevAudioRev === next.audioRevision) return;
    if (hotSwapTimer) clearTimeout(hotSwapTimer);
    hotSwapTimer = setTimeout(() => void hotSwap(), 160);
  };

  // ---------------------------------------------------------------- session sync
  const applySession = (next: SessionState, extra: Partial<StudioStore> = {}) => {
    const prev = get().session;
    const sel = defaultSelection(next, extra.selectedTrackId ?? get().selectedTrackId, extra.selectedClipId ?? get().selectedClipId);
    const clipStillThere = findClip(next, sel.selectedClipId);
    const noteIds = new Set(clipStillThere?.notes?.map((n) => n.id) ?? []);
    const selectedNoteIds = (extra.selectedNoteIds ?? get().selectedNoteIds).filter((id) => noteIds.has(id));
    set({ session: next, connection: 'online', ...extra, ...sel, selectedNoteIds });
    if (prev?.tempo !== next.tempo || prev?.loopEnabled !== next.loopEnabled || prev?.loopStartBeat !== next.loopStartBeat || prev?.loopEndBeat !== next.loopEndBeat) {
      audioPlayer.updateLoop(next.loopEnabled, next.loopStartBeat, next.loopEndBeat, next.tempo);
      if (get().isPlaying && get().auditionMode !== 'live') void hotSwap();
    }
    scheduleLiveHotSwap(prev?.audioRevision, next);
  };

  const scheduleHistoryRefresh = (delay = 180) => {
    if (historyTimer) clearTimeout(historyTimer);
    historyTimer = setTimeout(() => void get().refreshHistory(), delay);
  };

  const markAgentIdleLater = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (get().engineStatus?.lock) return markAgentIdleLater();
      set((s) => ({ agent: { ...s.agent, status: 'idle', edits: 0 } }));
    }, 6000);
  };

  const noteExternalActivity = () => {
    set((s) => ({
      agent: { status: 'editing', edits: s.agent.edits + 1, lastActivity: Date.now(), seen: true },
    }));
    markAgentIdleLater();
  };

  /**
   * Run a musician mutation. Revisions it produces are remembered so the SSE
   * echo is not mistaken for agent activity.
   */
  async function mutate<T extends { session?: SessionState }>(
    run: () => Promise<T>,
    opts: { extra?: (res: T) => Partial<StudioStore>; history?: boolean; error?: string; transport?: boolean } = {}
  ): Promise<T | null> {
    const lock = get().engineStatus?.lock;
    if (lock && !opts.transport) {
      lockedToast(lock.title);
      return null;
    }
    localPending++;
    try {
      const res = await run();
      if (res.session) {
        rememberOwn(res.session.revision);
        applySession(res.session, opts.extra?.(res) ?? {});
      }
      if (opts.history !== false) scheduleHistoryRefresh(60);
      return res;
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'transaction_locked' || e.code === 'transaction_active') {
        void get().refreshStatus();
        const st = (e.body?.status as EngineStatus | undefined) ?? get().engineStatus;
        lockedToast(st?.lock?.title);
      } else if (e.code === 'revision_conflict') {
        void get().refreshSession().catch(() => {});
        get().toast('The session changed underneath that edit', 'info', { detail: 'It has been refreshed. Try again.' });
      } else {
        get().toast(opts.error ?? 'Edit failed', 'error', { detail: e.message });
      }
      return null;
    } finally {
      // Let the SSE echo of this mutation arrive before treating revisions as external
      setTimeout(() => {
        localPending = Math.max(0, localPending - 1);
      }, 250);
    }
  }

  function recoveryNotice(res: { backupPath?: string }, text: string) {
    if (res.backupPath) {
      get().toast(text, 'success', {
        detail: `Your previous unsaved session was kept as a recovery copy: ${res.backupPath.split('/').slice(-2).join('/')}`,
      });
    } else {
      get().toast(text, 'success');
    }
  }

  let lastLockToast = 0;
  function lockedToast(title?: string) {
    if (Date.now() - lastLockToast < 2500) return;
    lastLockToast = Date.now();
    get().toast('Agent is editing', 'agent', {
      detail: `${title ? `“${title}” is in progress. ` : ''}Editing resumes when it finishes; you can still play, loop and mark spots.`,
    });
  }

  const resetPlaybackForNewSession = () => {
    audioPlayer.stop();
    audioPlayer.invalidatePreviewCache();
    set({
      isPlaying: false,
      playheadBeat: 0,
      playStartBeat: 0,
      reviewTxId: null,
      auditionMode: 'live',
      selectedNoteIds: [],
    });
  };

  const onHistory = (history: TransactionRecord[], initial = false) => {
    const fresh: TransactionRecord[] = [];
    for (const tx of history) {
      const prev = knownTx.get(tx.id);
      if (prev === undefined && !initial && tx.actor === 'agent' && tx.status === 'pending_review') fresh.push(tx);
      knownTx.set(tx.id, tx.status);
    }
    set({ history });

    const s = get();
    const newest = history[0];
    if (s.agent.status === 'editing' && newest && newest.actor === 'musician' && s.session && newest.revisionAfter === s.session.revision) {
      // External edits came from another musician client, not an agent
      set((st) => ({ agent: { ...st.agent, status: 'idle', edits: 0 } }));
    }
    if (!fresh.length) return;

    const tx = fresh[0];
    if (idleTimer) clearTimeout(idleTimer);
    set((st) => ({ agent: { ...st.agent, status: 'idle', edits: 0, seen: true, lastActivity: Date.now() } }));
    const settings = useSettings.getState();
    if (settings.agentFocus) {
      const focus = primaryClip(tx);
      set({
        reviewTxId: tx.id,
        railTab: 'cues',
    cues: [],
    mark: null,
    recording: false,
        ...(focus ? { selectedClipId: focus.clipId, selectedTrackId: focus.trackId, selectedNoteIds: [] } : {}),
      });
    }
    if (settings.agentAutoAudition && get().isPlaying) {
      void get().setAuditionMode('after', tx.id);
    }
    if (settings.agentToasts) {
      get().toast(fresh.length > 1 ? `${fresh.length} agent changes ready` : tx.title, 'agent', {
        detail: tx.summary,
        action: { label: 'Review', run: () => get().focusReview(tx.id) },
      });
    }
  };

  const connectEvents = () => {
    if (sse) sse.close();
    sse = new EventSource('/api/engine/events');
    sse.onopen = () => {
      const wasOffline = get().connection === 'offline';
      set({ connection: 'online' });
      if (wasOffline) void get().refreshSession().catch(() => {});
    };
    sse.onerror = () => {
      if (sse?.readyState !== EventSource.OPEN) set({ connection: 'offline' });
    };
    sse.addEventListener('session_updated', (ev) => {
      let next: SessionState;
      try {
        next = JSON.parse((ev as MessageEvent).data);
      } catch {
        return;
      }
      const cur = get().session;
      if (cur && next.revision < cur.revision) return;
      if (!cur || next.revision > cur.revision) {
        const mine = localPending > 0 || ownRevisions.has(next.revision);
        applySession(next);
        if (!mine) noteExternalActivity();
      }
      scheduleHistoryRefresh();
      void get().refreshStatus();
    });
  };

  return {
    session: null,
    history: [],
    savedSessions: [],
    connection: 'connecting',
    loading: true,

    isPlaying: false,
    isRendering: false,
    playheadBeat: 0,
    playStartBeat: 0,

    auditionMode: 'live',
    reviewTxId: null,
    agent: { status: 'idle', edits: 0, lastActivity: null, seen: false },
    engineStatus: null,

    selectedTrackId: null,
    selectedClipId: null,
    selectedNoteIds: [],
    focusArea: 'arrangement',
    dockTab: 'editor',
    railTab: 'cues',
    cues: [],
    mark: null,
    recording: false,

    settingsOpen: false,
    settingsSection: 'appearance',
    toasts: [],
    contextMenu: null,
    prompt: null,
    revertDialog: null,
    newSessionOpen: false,

    // ---------------------------------------------------------------- lifecycle
    init: async () => {
      set({ loading: true, connection: 'connecting' });
      try {
        const [sess, saved] = await Promise.all([
          api<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/session'),
          api<{ sessions: SavedSessionInfo[] }>('/api/engine/sessions').catch(() => ({ sessions: [] })),
        ]);
        const pending = sess.history.find((h) => h.status === 'pending_review');
        set({
          session: sess.session,
          savedSessions: saved.sessions ?? [],
          loading: false,
          connection: 'online',
          reviewTxId: pending?.id ?? null,
          playheadBeat: sess.session.loopEnabled ? sess.session.loopStartBeat : 0,
          playStartBeat: sess.session.loopEnabled ? sess.session.loopStartBeat : 0,
          ...defaultSelection(sess.session, null, null),
        });
        if (sess.history.some((h) => h.actor === 'agent')) set((s) => ({ agent: { ...s.agent, seen: true } }));
        onHistory(sess.history, true);
        audioPlayer.updateLoop(sess.session.loopEnabled, sess.session.loopStartBeat, sess.session.loopEndBeat, sess.session.tempo);
        connectEvents();
        void get().fetchCues();
        setInterval(() => void get().fetchCues(), 2500);
        void get().refreshStatus();
        setInterval(() => void get().refreshStatus(), 1500);
      } catch (err) {
        set({ loading: false, connection: 'offline' });
        get().toast('Cannot reach the Tracktion engine', 'error', { detail: (err as Error).message });
        setTimeout(() => void get().init(), 3000);
      }
    },

    refreshSession: async () => {
      const res = await api<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/session');
      applySession(res.session);
      onHistory(res.history);
    },

    refreshHistory: async () => {
      try {
        const res = await api<{ history: TransactionRecord[] }>('/api/engine/history');
        onHistory(res.history);
      } catch {
        // transient
      }
    },

    fetchSavedSessions: async () => {
      try {
        const res = await api<{ sessions: SavedSessionInfo[] }>('/api/engine/sessions');
        set({ savedSessions: res.sessions ?? [] });
      } catch {
        // non-fatal
      }
    },

    // ---------------------------------------------------------------- UI
    toast: (text, kind = 'info', opts = {}) => {
      const id = ++toastSeq;
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind, ...opts }] }));
      const ttl = kind === 'error' ? 6500 : kind === 'agent' ? 8000 : 3200;
      toastTimers.set(
        id,
        setTimeout(() => get().dismissToast(id), ttl)
      );
    },
    dismissToast: (id) => {
      const t = toastTimers.get(id);
      if (t) clearTimeout(t);
      toastTimers.delete(id);
      set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
    },
    openContextMenu: (x, y, items) => set({ contextMenu: { x, y, items } }),
    closeContextMenu: () => set({ contextMenu: null }),
    openPrompt: (p) => set({ prompt: p }),
    closePrompt: () => set({ prompt: null }),
    openSettings: (section) => set({ settingsOpen: true, settingsSection: section ?? get().settingsSection }),
    closeSettings: () => set({ settingsOpen: false }),
    setNewSessionOpen: (open) => set({ newSessionOpen: open }),
    setDockTab: (tab) => {
      set({ dockTab: tab });
      if (!useSettings.getState().dockOpen) useSettings.getState().set('dockOpen', true);
    },
    setRailTab: (tab) => set({ railTab: tab }),
    setMark: (mark) => set({ mark }),
    setRecording: (v) => set({ recording: v }),
    refreshStatus: async () => {
      try {
        const res = await fetch('/api/engine/session/status');
        if (!res.ok) return; // older engine without status support
        const data = (await res.json()) as { status?: EngineStatus };
        if (!data.status) return;
        const prev = get().engineStatus;
        set({ engineStatus: data.status });
        if (data.status.lock && data.status.lock.actor === 'agent') {
          set((s) => ({ agent: { ...s.agent, status: 'editing', seen: true, lastActivity: s.agent.lastActivity ?? Date.now() } }));
        } else if (prev?.lock && !data.status.lock) {
          scheduleHistoryRefresh(50);
        }
      } catch {
        // offline
      }
    },
    fetchCues: async () => {
      try {
        const res = await api<{ cues: Cue[] }>('/api/cues?all=1');
        const prev = new Map(get().cues.map((c) => [c.id, c.status]));
        for (const c of res.cues) {
          const was = prev.get(c.id);
          if (was && was !== c.status && c.status === 'done') {
            get().toast('Agent resolved a cue', 'agent', { detail: c.agentNote || c.text });
          }
        }
        set({ cues: res.cues });
      } catch {
        // server unavailable
      }
    },
    addCue: async (cue) => {
      try {
        await api('/api/cues', { method: 'POST', ...json(cue) });
        await get().fetchCues();
        set({ mark: null, railTab: 'cues' });
      } catch (err) {
        get().toast('Could not save cue', 'error', { detail: (err as Error).message });
      }
    },
    updateCue: async (id, patch) => {
      await api(`/api/cues/${enc(id)}`, { method: 'PATCH', ...json(patch) }).catch(() => {});
      await get().fetchCues();
    },
    deleteCue: async (id) => {
      await api(`/api/cues/${enc(id)}`, { method: 'DELETE' }).catch(() => {});
      await get().fetchCues();
    },
    setFocusArea: (area) => {
      if (get().focusArea !== area) set({ focusArea: area });
    },

    // ---------------------------------------------------------------- selection
    selectTrack: (trackId) => {
      const track = get().session?.tracks.find((t) => t.id === trackId);
      const keepClip = track?.clips.some((c) => c.id === get().selectedClipId);
      set({
        selectedTrackId: trackId,
        selectedClipId: keepClip ? get().selectedClipId : (track?.clips[0]?.id ?? get().selectedClipId),
        selectedNoteIds: keepClip ? get().selectedNoteIds : [],
      });
    },
    selectClip: (clipId, opts = {}) => {
      const clip = findClip(get().session, clipId);
      set({
        selectedClipId: clipId,
        selectedTrackId: clip?.trackId ?? get().selectedTrackId,
        selectedNoteIds: clipId === get().selectedClipId ? get().selectedNoteIds : [],
      });
      if (opts.openEditor && clip) {
        get().setDockTab('editor');
      }
    },
    setSelectedNotes: (ids) => set({ selectedNoteIds: ids }),

    // ---------------------------------------------------------------- transport
    play: async (fromBeat) => {
      const start = fromBeat ?? get().playheadBeat;
      const opts = playOptions(start);
      if (!opts) return;
      set({ isRendering: !audioPlayer.isCached(opts.cacheKey), playStartBeat: start });
      try {
        await audioPlayer.play(opts);
        set({ isPlaying: true });
      } catch (err) {
        set({ isPlaying: false });
        get().toast('Playback failed', 'error', { detail: (err as Error).message });
      } finally {
        set({ isRendering: false });
      }
    },
    stop: () => {
      audioPlayer.stop();
      set({ isPlaying: false, playheadBeat: get().playStartBeat });
    },
    togglePlay: async () => {
      if (get().isPlaying) get().stop();
      else await get().play();
    },
    seek: (beat) => {
      const b = Math.max(0, beat);
      set({ playheadBeat: b, playStartBeat: b });
      if (get().isPlaying) void get().play(b);
    },
    returnToStart: () => {
      const s = get().session;
      const target = s?.loopEnabled && get().playheadBeat > s.loopStartBeat + 0.01 ? s.loopStartBeat : 0;
      get().seek(target);
    },
    previewNote: (trackId, pitch, velocity = 100) => {
      void audioPlayer.previewNote(trackId, pitch, velocity);
    },

    // ---------------------------------------------------------------- review
    focusReview: (txId) => {
      const tx = txId ? get().history.find((h) => h.id === txId) : null;
      const focus = tx ? primaryClip(tx) : null;
      set({
        reviewTxId: txId,
        railTab: txId ? 'review' : get().railTab,
        auditionMode: txId ? get().auditionMode : 'live',
        ...(focus ? { selectedClipId: focus.clipId, selectedTrackId: focus.trackId, selectedNoteIds: [] } : {}),
      });
      if (txId && !useSettings.getState().railOpen) useSettings.getState().set('railOpen', true);
      if (!txId && get().isPlaying) void hotSwap();
    },
    setAuditionMode: async (mode, txId) => {
      const target = txId ?? get().reviewTxId;
      const tx = target ? get().history.find((h) => h.id === target) : null;
      if (mode !== 'live' && !txAudio(tx, mode)) {
        get().toast(`No ${mode === 'before' ? 'A (before)' : 'B (after)'} render for this change`, 'info', {
          detail: 'Single edits are not rendered. Agents get A/B audio by grouping edits in a transaction.',
        });
        return;
      }
      set({ auditionMode: mode, reviewTxId: target });
      await hotSwap();
    },
    auditionTransaction: async (txId, mode) => {
      await get().setAuditionMode(mode, txId);
      if (!get().isPlaying && get().auditionMode === mode) {
        const tx = get().history.find((h) => h.id === txId);
        const passage = tx?.audition?.scope === 'passage' ? tx.audition.startBeat : undefined;
        const range = touchedRange(tx, get().session);
        const start = passage ?? range?.start;
        await get().play(start !== undefined && !get().session?.loopEnabled ? start : undefined);
      }
    },
    loopTransaction: async (txId) => {
      const s = get();
      const range = touchedRange(
        s.history.find((h) => h.id === txId),
        s.session
      );
      if (!range || !s.session) {
        get().toast('This change has no timeline range to loop', 'info');
        return;
      }
      await get().setLoop(true, range.start, range.end);
      set({ reviewTxId: txId });
      get().seek(range.start);
      get().toast(`Looping ${barRangeLabel(range.start, range.end, s.session.timeSigNumerator)}`, 'info');
    },
    acceptTransaction: async (txId) => {
      try {
        const res = await api<{ history: TransactionRecord[] }>(`/api/engine/transactions/${enc(txId)}/accept`, {
          method: 'POST',
          body: '{}',
        });
        const nextPending = res.history.find((h) => h.status === 'pending_review' && h.id !== txId);
        onHistory(res.history);
        if (get().reviewTxId === txId) {
          set({ reviewTxId: nextPending?.id ?? null, auditionMode: 'live' });
          if (get().isPlaying) void hotSwap();
        }
        get().toast('Kept', 'success');
      } catch (err) {
        get().toast('Could not keep change', 'error', { detail: (err as Error).message });
      }
    },
    requestRevert: async (txId) => {
      const s = get();
      const tx = s.history.find((h) => h.id === txId);
      if (!tx || tx.status === 'reverted') return;
      if (s.session && tx.revisionAfter === s.session.revision) {
        await get().revertTransaction(txId);
        return;
      }
      set({ revertDialog: { txId, title: tx.title, phase: 'loading' } });
      try {
        const res = await api<{ plan: RevertPlanItem[] }>(`/api/engine/transactions/${enc(txId)}/revert?dryRun=true`, {
          method: 'POST',
          body: '{}',
        });
        if (get().revertDialog?.txId === txId) set({ revertDialog: { txId, title: tx.title, phase: 'plan', plan: res.plan ?? [] } });
      } catch (err) {
        if (get().revertDialog?.txId !== txId) return;
        if (err instanceof ApiError && err.code === 'revert_conflict') {
          set({
            revertDialog: {
              txId,
              title: tx.title,
              phase: 'conflict',
              conflicts: (err.body?.conflicts as RevertConflict[]) ?? [],
              plan: (err.body?.plan as RevertPlanItem[]) ?? [],
            },
          });
        } else {
          set({ revertDialog: { txId, title: tx.title, phase: 'error', error: (err as Error).message } });
        }
      }
    },
    closeRevertDialog: () => set({ revertDialog: null }),
    revertTransaction: async (txId) => {
      localPending++;
      try {
        const res = await api<{ session: SessionState; history: TransactionRecord[] }>(
          `/api/engine/transactions/${enc(txId)}/revert`,
          { method: 'POST', body: '{}' }
        );
        rememberOwn(res.session.revision);
        const nextPending = res.history.find((h) => h.status === 'pending_review' && h.id !== txId);
        applySession(res.session, { reviewTxId: nextPending?.id ?? null, auditionMode: 'live' });
        onHistory(res.history);
        const latest = get().session;
        const selective = res.history.some((h) => h.title.startsWith('Revert: ') && h.revisionAfter === latest?.revision);
        get().toast('Reverted', 'info', {
          detail: selective
            ? 'Only this change was undone; later edits were kept. The revert has its own review card.'
            : 'Undo restores it if you change your mind.',
        });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'revert_conflict') {
          const tx = get().history.find((h) => h.id === txId);
          set({
            revertDialog: {
              txId,
              title: tx?.title ?? txId,
              phase: 'conflict',
              conflicts: (err.body?.conflicts as RevertConflict[]) ?? [],
              plan: (err.body?.plan as RevertPlanItem[]) ?? [],
            },
          });
        } else {
          get().toast('Could not revert', 'error', { detail: (err as Error).message });
        }
      } finally {
        setTimeout(() => {
          localPending = Math.max(0, localPending - 1);
        }, 250);
      }
    },

    // ---------------------------------------------------------------- session
    setTempo: async (bpm) => {
      await mutate(() =>
        api<{ session: SessionState }>('/api/engine/session', { method: 'PATCH', ...json({ tempo: bpm, actor: 'musician' }) })
      );
    },
    setTimeSignature: async (n, d) => {
      await mutate(() =>
        api<{ session: SessionState }>('/api/engine/session', {
          method: 'PATCH',
          ...json({ timeSigNumerator: n, timeSigDenominator: d, actor: 'musician' }),
        })
      );
    },
    setKey: async (root, scale) => {
      await mutate(() =>
        api<{ session: SessionState }>('/api/engine/session', {
          method: 'PATCH',
          ...json({ keyRoot: root, keyScale: scale, actor: 'musician' }),
        })
      );
    },
    setLoop: async (enabled, start, end) => {
      const s0 = Math.max(0, start);
      const e0 = Math.max(s0 + 0.25, end);
      audioPlayer.updateLoop(enabled, s0, e0, get().session?.tempo);
      const cur = get().session;
      if (cur) set({ session: { ...cur, loopEnabled: enabled, loopStartBeat: s0, loopEndBeat: e0 } });
      if (get().isPlaying && get().auditionMode !== 'live') void hotSwap();
      await mutate(
        () =>
          api<{ session: SessionState }>('/api/engine/session', {
            method: 'PATCH',
            ...json({ loopEnabled: enabled, loopStartBeat: s0, loopEndBeat: e0 }),
          }),
        { history: false, transport: true }
      );
    },
    toggleLoop: async () => {
      const s = get().session;
      if (!s) return;
      await get().setLoop(!s.loopEnabled, s.loopStartBeat, s.loopEndBeat);
    },
    setMasterMix: async (volumeDb, pan) => {
      await mutate(() =>
        api<{ session: SessionState }>('/api/engine/session', {
          method: 'PATCH',
          ...json({ masterVolumeDb: volumeDb, masterPan: pan, actor: 'musician' }),
        })
      );
    },
    loadTemplate: async (template) => {
      resetPlaybackForNewSession();
      const res = await mutate(() =>
        api<{ session: SessionState; backupPath?: string }>('/api/engine/session/template', { method: 'POST', ...json({ template, force: true }) })
      );
      if (res?.session) {
        set(defaultSelection(res.session, null, null));
        recoveryNotice(res, `Opened “${res.session.name}”`);
      }
    },
    loadSavedSession: async (filePath) => {
      resetPlaybackForNewSession();
      const res = await mutate(() =>
        api<{ session: SessionState; backupPath?: string }>('/api/engine/session/load', { method: 'POST', ...json({ filePath, force: true }) })
      );
      if (res?.session) {
        set(defaultSelection(res.session, null, null));
        recoveryNotice(res, `Opened “${res.session.name}”`);
      }
    },
    newSession: async (name, tempo, keyRoot, keyScale) => {
      resetPlaybackForNewSession();
      const res = await mutate(() =>
        api<{ session: SessionState; backupPath?: string }>('/api/engine/session/new', { method: 'POST', ...json({ name, tempo, keyRoot, keyScale, force: true }) })
      );
      if (res?.session) recoveryNotice(res, `Created “${name}”`);
    },
    saveSession: async () => {
      const res = await mutate(
        () => api<{ filePath: string; session: SessionState }>('/api/engine/session/save', { method: 'POST', body: '{}' }),
        { history: false, error: 'Save failed' }
      );
      if (res) {
        await get().fetchSavedSessions();
        get().toast('Saved', 'success', { detail: res.filePath.split('/').pop() });
      }
    },
    exportBundle: async () => {
      get().toast('Collecting the project…', 'info', { detail: 'Copying the session and every audio file it uses.' });
      try {
        const res = await api<{ downloadUrl?: string; file?: string; complete?: boolean; missing?: string[]; assets?: number; enginePath?: string }>(
          '/api/export/bundle',
          { method: 'POST', body: '{}' }
        );
        if (!res.downloadUrl) {
          get().toast('Project exported on the engine host', 'info', { detail: res.enginePath });
          return;
        }
        const a = document.createElement('a');
        a.href = res.downloadUrl;
        a.download = res.file ?? 'project.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (res.complete === false) {
          get().toast('Exported, but some audio is missing', 'error', { detail: (res.missing ?? []).join('\n') });
        } else {
          get().toast('Project exported', 'success', { detail: `${res.assets ?? 0} audio files included. Unzip and open the .tracktionedit.` });
        }
      } catch (err) {
        get().toast('Export failed', 'error', { detail: (err as Error).message });
      }
    },
    exportMix: () => {
      const name = (get().session?.name ?? 'amartrack-mix').replace(/[^\w.-]+/g, '_');
      const a = document.createElement('a');
      a.href = `/api/engine/audio/export?name=${enc(name)}`;
      a.download = `${name}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      get().toast('Rendering mixdown…', 'info', { detail: 'Your browser will download the WAV when it is ready.' });
    },
    undo: async () => {
      if (!get().session?.canUndo) return;
      const res = await mutate(
        () => api<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/undo', { method: 'POST', body: '{}' }),
        { error: 'Nothing to undo' }
      );
      if (res) set({ auditionMode: 'live' });
    },
    redo: async () => {
      if (!get().session?.canRedo) return;
      const res = await mutate(
        () => api<{ session: SessionState; history: TransactionRecord[] }>('/api/engine/redo', { method: 'POST', body: '{}' }),
        { error: 'Nothing to redo' }
      );
      if (res) set({ auditionMode: 'live' });
    },

    // ---------------------------------------------------------------- tracks
    addTrack: async (name, type, preset) => {
      await mutate(
        () =>
          api<{ track: Track; session: SessionState }>('/api/engine/tracks', {
            method: 'POST',
            ...json({ name, type, instrumentPreset: preset, actor: 'musician' }),
          }),
        { extra: (r) => ({ selectedTrackId: r.track.id }) }
      );
    },
    updateTrack: async (trackId, patch) => {
      if ('instrumentPreset' in patch) audioPlayer.invalidatePreviewCache(trackId);
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}`, {
          method: 'PATCH',
          ...json({ ...patch, actor: 'musician' }),
        })
      );
    },
    deleteTrack: async (trackId) => {
      audioPlayer.invalidatePreviewCache(trackId);
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}?actor=musician`, { method: 'DELETE' })
      );
    },

    // ---------------------------------------------------------------- clips
    addMidiClip: async (trackId, name, startBeat, lengthBeats) => {
      await mutate(
        () =>
          api<{ clip: Clip; session: SessionState }>(`/api/engine/tracks/${enc(trackId)}/clips/midi`, {
            method: 'POST',
            ...json({ name, startBeat, lengthBeats, notes: [], actor: 'musician' }),
          }),
        { extra: (r) => ({ selectedTrackId: trackId, selectedClipId: r.clip.id, selectedNoteIds: [] }) }
      );
    },
    uploadAudioFile: async (file, trackId, startBeat = 0) => {
      const fd = new FormData();
      fd.append('file', file);
      if (trackId) fd.append('trackId', trackId);
      fd.append('startBeat', String(startBeat));
      fd.append('name', file.name.replace(/\.[^.]+$/, ''));
      get().toast(`Importing ${file.name}…`, 'info');
      const res = await mutate(
        () => api<{ clip?: Clip; session: SessionState }>('/api/audio/upload', { method: 'POST', body: fd }),
        { extra: (r) => (r.clip ? { selectedClipId: r.clip.id, selectedTrackId: r.clip.trackId } : {}), error: 'Import failed' }
      );
      if (res) get().toast(`Imported ${file.name}`, 'success');
    },
    updateClip: async (clipId, patch) => {
      const res = await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}`, {
          method: 'PATCH',
          ...json({ ...patch, actor: 'musician' }),
        })
      );
      return res !== null;
    },
    splitClip: async (clipId, beat) => {
      const at = beat ?? get().playheadBeat;
      await mutate(
        () =>
          api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/split`, {
            method: 'POST',
            ...json({ splitBeat: at, actor: 'musician' }),
          }),
        { error: 'Place the playhead inside the clip to split it' }
      );
    },
    duplicateClip: async (clipId) => {
      await mutate(
        () =>
          api<{ clip: Clip; session: SessionState }>(`/api/engine/clips/${enc(clipId)}/duplicate`, {
            method: 'POST',
            ...json({ actor: 'musician' }),
          }),
        { extra: (r) => ({ selectedClipId: r.clip.id, selectedNoteIds: [] }) }
      );
    },
    deleteClip: async (clipId) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}?actor=musician`, { method: 'DELETE' })
      );
    },

    // ---------------------------------------------------------------- notes
    addNotes: async (clipId, notes) => {
      const res = await mutate(
        () =>
          api<{ noteIds: string[]; session: SessionState }>(`/api/engine/clips/${enc(clipId)}/notes`, {
            method: 'POST',
            ...json({ notes, actor: 'musician' }),
          }),
        { extra: (r) => ({ selectedNoteIds: r.noteIds ?? [] }) }
      );
      return res?.noteIds ?? [];
    },
    updateNote: async (clipId, noteId, patch) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/notes/${enc(noteId)}`, {
          method: 'PATCH',
          ...json({ ...patch, actor: 'musician' }),
        })
      );
    },
    replaceNotes: async (clipId, notes, reselect) => {
      await mutate(
        () =>
          api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/notes`, {
            method: 'PUT',
            ...json({ notes: notes.map(({ pitch, startBeat, lengthBeats, velocity }) => ({ pitch, startBeat, lengthBeats, velocity })), actor: 'musician' }),
          }),
        {
          extra: (r) => {
            if (!reselect?.length) return { selectedNoteIds: [] };
            const clip = findClip(r.session ?? null, clipId);
            const ids: string[] = [];
            for (const want of reselect) {
              const hit = clip?.notes?.find(
                (n) => n.pitch === want.pitch && Math.abs(n.startBeat - want.startBeat) < 0.002 && !ids.includes(n.id)
              );
              if (hit) ids.push(hit.id);
            }
            return { selectedNoteIds: ids };
          },
        }
      );
    },
    deleteNotes: async (clipId, noteIds) => {
      if (!noteIds.length) return;
      await mutate(
        () =>
          api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/notes/delete`, {
            method: 'POST',
            ...json({ noteIds, actor: 'musician' }),
          }),
        { extra: () => ({ selectedNoteIds: [] }) }
      );
    },
    quantizeClip: async (clipId, grid, strength = 1) => {
      const res = await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/quantize`, {
          method: 'POST',
          ...json({ gridBeats: grid, strength, actor: 'musician' }),
        })
      );
      if (res) get().toast('Quantized', 'success');
    },
    humanizeClip: async (clipId) => {
      const res = await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/humanize`, {
          method: 'POST',
          ...json({ timingBeats: 0.03, velocityRange: 12, actor: 'musician' }),
        })
      );
      if (res) get().toast('Humanized timing and velocity', 'success');
    },
    transposeClip: async (clipId, semitones) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/clips/${enc(clipId)}/transpose`, {
          method: 'POST',
          ...json({ semitones, actor: 'musician' }),
        })
      );
    },

    // ---------------------------------------------------------------- devices
    addPlugin: async (trackId, type) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}/plugins`, {
          method: 'POST',
          ...json({ type, actor: 'musician' }),
        })
      );
    },
    updatePlugin: async (trackId, pluginId, patch) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}/plugins/${enc(pluginId)}`, {
          method: 'PATCH',
          ...json({ ...patch, actor: 'musician' }),
        })
      );
    },
    addSend: async (trackId, busTrackId, levelDb = -12, preFader = false) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}/sends`, {
          method: 'POST',
          ...json({ busTrackId, levelDb, preFader, actor: 'musician' }),
        })
      );
    },
    removePlugin: async (trackId, pluginId) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/tracks/${enc(trackId)}/plugins/${enc(pluginId)}?actor=musician`, {
          method: 'DELETE',
        })
      );
    },

    // ---------------------------------------------------------------- markers
    addMarker: async (name, beat) => {
      await mutate(() =>
        api<{ session: SessionState }>('/api/engine/markers', { method: 'POST', ...json({ name, beat, actor: 'musician' }) })
      );
    },
    deleteMarker: async (markerId) => {
      await mutate(() =>
        api<{ session: SessionState }>(`/api/engine/markers/${enc(markerId)}?actor=musician`, { method: 'DELETE' })
      );
    },
  };
});

/** Convenience selectors */
export const usePendingReviews = () =>
  useStudioStore(useShallow((s) => s.history.filter((h) => h.status === 'pending_review')));

export function useSelectedClip(): Clip | undefined {
  const session = useStudioStore((s) => s.session);
  const id = useStudioStore((s) => s.selectedClipId);
  return findClip(session, id);
}

export function useReviewTx(): TransactionRecord | undefined {
  const id = useStudioStore((s) => s.reviewTxId);
  const history = useStudioStore((s) => s.history);
  return id ? history.find((h) => h.id === id) : undefined;
}
