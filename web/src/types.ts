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
  /** Filter plugins: lowpass | highpass. */
  mode?: 'lowpass' | 'highpass';
  /** Convolution reverb impulse name. */
  impulseResponse?: string;
  /** Sends (type "send"): target bus track, level and fader position. */
  busTrackId?: string | null;
  bus?: number;
  levelDb?: number;
  preFader?: boolean;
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
  /** Source-sequence beat shown at the clip's left edge (MIDI). */
  contentOffsetBeats?: number;
  sourceFile?: string;
  offsetSeconds?: number;
  gainDb?: number;
  fadeInBeats?: number;
  fadeOutBeats?: number;
  pitchSemitones?: number;
  speedRatio?: number;
  /** Peaks of the region the clip plays (offsetSeconds..sourceEndSeconds). */
  peaks?: number[];
  sourceDurationSeconds?: number;
  sourceEndSeconds?: number;
  reversed?: boolean;
  reversedFrom?: string;
  tuned?: boolean;
  tunedFrom?: string;
  tune?: { settings: Record<string, unknown>; corrections: { startBeat: number; endBeat: number; from: string; fromCents: number; to: string; shiftCents: number; listed: boolean }[] };
}

export interface Track {
  id: string;
  index: number;
  name: string;
  /** bus: a return track fed by other tracks' sends; it holds no clips. */
  type: 'midi' | 'audio' | 'drums' | 'bus';
  color: string;
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  instrumentPreset: string;
  plugins: PluginInfo[];
  clips: Clip[];
  /** Aux bus number for bus tracks, else null. */
  bus?: number | null;
  /** Automation lanes that have points. */
  automation?: { target: string; name: string; unit: string; min: number; max: number; points: { beat: number; value: number; curve?: number }[] }[];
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
  /** Passage-scoped A/B (grouped transactions); null for single edits. */
  audition?: TransactionAudition | null;
}

export interface TransactionAudition {
  scope: 'passage' | 'song' | 'none';
  /** Beat range of the passage renders (bar-aligned). */
  startBeat: number;
  endBeat: number;
  songEndBeat: number;
  changedStartBeat?: number;
  changedEndBeat?: number;
  before: { startSeconds: number; endSeconds: number };
  after: { startSeconds: number; endSeconds: number };
  passageAvailable: boolean;
  reason?: string;
}

export interface SavedSessionInfo {
  name: string;
  filePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const INSTRUMENT_PRESETS = [
  { id: 'rhodes', label: 'Warm Rhodes', engine: '4OSC', type: 'midi' },
  { id: 'piano_keys', label: 'Studio Keys', engine: '4OSC', type: 'midi' },
  { id: 'warm_pad', label: 'Analog Pad', engine: '4OSC', type: 'midi' },
  { id: 'sub_bass', label: 'Deep Sub Bass', engine: '4OSC', type: 'midi' },
  { id: 'synth_bass', label: 'Analog Synth Bass', engine: '4OSC', type: 'midi' },
  { id: 'pluck_lead', label: 'Pluck Lead', engine: '4OSC', type: 'midi' },
  { id: 'acid_lead', label: 'Acid Lead', engine: '4OSC', type: 'midi' },
  { id: 'fm_bell', label: 'Glass FM Bell', engine: '4OSC', type: 'midi' },
  { id: 'drum_kit_lofi', label: 'Dusty Lo-Fi Kit', engine: 'Sampler', type: 'drums' },
  { id: 'drum_kit_house', label: 'House Club Kit', engine: 'Sampler', type: 'drums' },
  { id: 'drum_kit_808', label: '808 Trap Kit', engine: 'Sampler', type: 'drums' },
  { id: 'none', label: 'Audio Channel', engine: 'Audio', type: 'audio' },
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

export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  pentatonic: [0, 2, 4, 7, 9],
  minor_pentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export function scaleLabel(scale: string): string {
  return scale.replace(/_/g, ' ');
}

export function presetInfo(id: string) {
  return INSTRUMENT_PRESETS.find((p) => p.id === id);
}
