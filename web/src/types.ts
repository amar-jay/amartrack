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
  sourceFile?: string;
  offsetSeconds?: number;
  gainDb?: number;
  fadeInBeats?: number;
  fadeOutBeats?: number;
  pitchSemitones?: number;
  speedRatio?: number;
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

export interface SavedSessionInfo {
  name: string;
  filePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const INSTRUMENT_PRESETS = [
  { id: 'rhodes', label: 'Warm Rhodes (4OSC)', type: 'midi' },
  { id: 'piano_keys', label: 'Studio Keys (4OSC)', type: 'midi' },
  { id: 'warm_pad', label: 'Analog Pad (4OSC)', type: 'midi' },
  { id: 'sub_bass', label: 'Deep Sub Bass (4OSC)', type: 'midi' },
  { id: 'synth_bass', label: 'Analog Synth Bass (4OSC)', type: 'midi' },
  { id: 'pluck_lead', label: 'Pluck Lead (4OSC)', type: 'midi' },
  { id: 'acid_lead', label: 'Acid Lead (4OSC)', type: 'midi' },
  { id: 'fm_bell', label: 'Glass FM Bell (4OSC)', type: 'midi' },
  { id: 'drum_kit_lofi', label: 'Dusty Lo-Fi Kit (Sampler)', type: 'drums' },
  { id: 'drum_kit_house', label: 'House Club Kit (Sampler)', type: 'drums' },
  { id: 'drum_kit_808', label: '808 Trap Kit (Sampler)', type: 'drums' },
  { id: 'none', label: 'Audio Channel (No Synth)', type: 'audio' },
] as const;

export const FX_TYPES = [
  { id: 'equaliser', label: '4-Band EQ' },
  { id: 'compressor', label: 'Compressor' },
  { id: 'reverb', label: 'Stereo Reverb' },
  { id: 'delay', label: 'Stereo Delay' },
  { id: 'chorus', label: 'Chorus' },
  { id: 'lowpass', label: 'Low-Pass Filter' },
  { id: 'phaser', label: 'Phaser' },
] as const;

export const DRUM_PITCH_LABELS: Record<number, string> = {
  36: 'Kick',
  37: 'Rim',
  38: 'Snare',
  39: 'Clap',
  42: 'Closed Hat',
  45: 'Low Tom',
  46: 'Open Hat',
  47: 'Mid Tom',
  49: 'Crash',
  50: 'High Tom',
  51: 'Ride',
  56: 'Perc',
};

export function midiPitchToName(pitch: number): string {
  const octave = Math.floor(pitch / 12) - 1;
  return `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${octave}`;
}

export function formatBarBeat(beat: number, beatsPerBar = 4): string {
  const clamped = Math.max(0, beat);
  const bar = Math.floor(clamped / beatsPerBar) + 1;
  const rem = clamped % beatsPerBar;
  const beatInBar = Math.floor(rem) + 1;
  const ticks = Math.floor((rem - Math.floor(rem)) * 100);
  return `${String(bar).padStart(2, '0')}.${beatInBar}.${String(ticks).padStart(2, '0')}`;
}
