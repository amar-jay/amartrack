export interface MidiNote {
  id: string;
  pitch: number;
  startBeat: number;
  lengthBeats: number;
  velocity: number;
}

export interface PluginParameter {
  id: string;
  name: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  label: string;
}

export interface PluginInfo {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
  isInstrument: boolean;
  parameters: PluginParameter[];
}

export interface Clip {
  id: string;
  trackId: string;
  type: 'midi' | 'audio';
  name: string;
  color: string;
  startBeat: number;
  lengthBeats: number;
  muted: boolean;
  notes?: MidiNote[];
  /** MIDI sequence beat at the visible clip start (for trimmed clips). */
  contentOffsetBeats?: number;
  sourceFile?: string;
  offsetSeconds?: number;
  gainDb?: number;
  fadeInBeats?: number;
  fadeOutBeats?: number;
  pitchSemitones?: number;
  speedRatio?: number;
  reversed?: boolean;
  reversedFrom?: string;
  sourceDurationSeconds?: number;
  sourceEndSeconds?: number;
  /** Peaks of the region the clip plays (offsetSeconds to sourceEndSeconds). */
  peaks?: number[];
}

export interface Track {
  id: string;
  index: number;
  name: string;
  type: 'midi' | 'audio' | 'drums';
  color: string;
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  instrumentPreset: string;
  plugins: PluginInfo[];
  clips: Clip[];
  /** Automation lanes that have points. */
  automation?: AutomationLane[];
}

export interface Marker {
  id: string;
  name: string;
  beat: number;
  color: string;
}

export interface SessionState {
  id: string;
  name: string;
  filePath: string;
  tempo: number;
  timeSigNumerator: number;
  timeSigDenominator: number;
  keyRoot: number;
  keyScale: string;
  lengthBeats: number;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  playheadBeat: number;
  isPlaying: boolean;
  canUndo: boolean;
  canRedo: boolean;
  revision: number;
  audioRevision: number;
  markers: Marker[];
  tracks: Track[];
  masterVolumeDb: number;
  masterPan: number;
}

export interface NoteModification {
  before: MidiNote;
  after: MidiNote;
}

export interface ClipDiffEntry {
  clipId: string;
  trackId: string;
  trackName: string;
  name: string;
  changes: string[];
  notesAdded: MidiNote[];
  notesRemoved: MidiNote[];
  notesModified: NoteModification[];
}

export interface SessionDiff {
  summary: string;
  tempoChanged?: { before: number; after: number };
  timeSigChanged?: { before: string; after: string };
  keyChanged?: { before: string; after: string };
  tracksAdded: Array<{
    trackId: string;
    name: string;
    type: string;
    instrumentPreset: string;
  }>;
  tracksRemoved: Array<{ trackId: string; name: string }>;
  tracksModified: Array<{ trackId: string; name: string; changes: string[] }>;
  clipsAdded: Array<{
    clipId: string;
    trackId: string;
    trackName: string;
    name: string;
    type: string;
    startBeat: number;
    lengthBeats: number;
    noteCount?: number;
  }>;
  clipsRemoved: Array<{
    clipId: string;
    trackId: string;
    trackName: string;
    name: string;
  }>;
  clipsModified: ClipDiffEntry[];
  pluginsChanged: Array<{
    trackId: string;
    trackName: string;
    pluginName: string;
    action: 'added' | 'removed' | 'modified';
    details: string;
  }>;
  markersChanged: Array<{
    action: 'added' | 'removed' | 'modified';
    name: string;
    beat: number;
  }>;
}

export interface TransactionRecord {
  id: string;
  revisionBefore: number;
  revisionAfter: number;
  actor: 'musician' | 'agent';
  title: string;
  prompt?: string;
  summary: string;
  timestamp: string;
  status: 'pending_review' | 'accepted' | 'reverted';
  diff: SessionDiff;
  hasBeforeAudio: boolean;
  hasAfterAudio: boolean;
  /** Passage-scoped A/B description (null for single edits). */
  audition?: TransactionAudition | null;
}

export interface AgentToolCallLog {
  tool: string;
  args: Record<string, unknown>;
  resultSummary: string;
  ok: boolean;
}

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  transactionId?: string;
  toolCalls?: AgentToolCallLog[];
}

export interface ProviderConfig {
  provider: 'local' | 'anthropic' | 'openai' | 'gemini' | 'openai_compatible';
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface TransactionAudition {
  scope: 'passage' | 'song' | 'none';
  /** Rendered range in absolute beats (bar-aligned). Passage WAVs start at startBeat. */
  startBeat: number;
  endBeat: number;
  /** End of the longer version; full-song WAVs cover 0..songEndBeat. */
  songEndBeat: number;
  changedStartBeat?: number;
  changedEndBeat?: number;
  before: { startSeconds: number; endSeconds: number };
  after: { startSeconds: number; endSeconds: number };
  passageAvailable: boolean;
  reason?: string;
  beforeError?: string;
  afterError?: string;
}

export interface AutomationPoint {
  beat: number;
  value: number;
  /** -1..1 segment shape toward the next point; 0 is linear. */
  curve?: number;
}

export interface AutomationLane {
  target: string;
  name: string;
  unit: string;
  min: number;
  max: number;
  points: AutomationPoint[];
  /** Current (static) value; present when listing targets. */
  value?: number;
}
