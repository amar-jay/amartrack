/**
 * Rich music theory utilities for Amartrack's built-in Composer Agent & Studio tools.
 * Generates genuine, expressive chord voicings, basslines, arpeggios, melodies, and drum grooves.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  pentatonic_major: [0, 2, 4, 7, 9],
  pentatonic_minor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

// Standard GM Drum Map pitches used by Amartrack's DrumKitGenerator & SamplerPlugin
export const DRUM_MAP = {
  kick: 36,
  rim: 37,
  snare: 38,
  clap: 39,
  closedHat: 42,
  lowTom: 45,
  openHat: 46,
  midTom: 47,
  crash: 49,
  highTom: 50,
  ride: 51,
  perc: 56,
} as const;

export interface NoteDraft {
  pitch: number;
  startBeat: number;
  lengthBeats: number;
  velocity: number;
}

export function parseKeyFromText(text: string): { root: number; scale: string } | null {
  const regex = /\b([A-Ga-g])([#b]?)\s*(major|maj|minor|min|m|dorian|lydian|mixolydian|phrygian|harmonic minor|pentatonic)?\b/i;
  // Prefer explicit "in <key>" phrasing first
  const inMatch = text.match(/\bin\s+([A-Ga-g])([#b]?)(?:\s*(major|maj|minor|min|dorian|lydian|mixolydian|phrygian|harmonic\s+minor|pentatonic)|\b(m)\b)?/i);
  const m = inMatch ?? text.match(/\b([A-Ga-g])([#b]?)\s+(major|maj|minor|min|dorian|lydian|mixolydian|phrygian|harmonic\s+minor)\b/i);
  if (!m) return null;

  const letterMap: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  let root = letterMap[m[1].toLowerCase()] ?? 0;
  if (m[2] === '#') root = (root + 1) % 12;
  if (m[2] === 'b') root = (root + 11) % 12;

  const rawScale = (m[3] || m[4] || 'minor').toLowerCase().trim();
  let scale = 'minor';
  if (rawScale === 'major' || rawScale === 'maj') scale = 'major';
  else if (rawScale === 'minor' || rawScale === 'min' || rawScale === 'm') scale = 'minor';
  else if (rawScale.includes('dorian')) scale = 'dorian';
  else if (rawScale.includes('lydian')) scale = 'lydian';
  else if (rawScale.includes('mixolydian')) scale = 'mixolydian';
  else if (rawScale.includes('phrygian')) scale = 'phrygian';
  else if (rawScale.includes('harmonic')) scale = 'harmonic_minor';
  else if (rawScale.includes('pentatonic')) scale = 'pentatonic_minor';

  return { root, scale };
}

export function scalePitch(root: number, scaleName: string, degree: number, octave = 4): number {
  const intervals = SCALES[scaleName] ?? SCALES.minor;
  const len = intervals.length;
  const octShift = Math.floor(degree / len);
  const idx = ((degree % len) + len) % len;
  return (octave + 1 + octShift) * 12 + root + intervals[idx];
}

/**
 * Builds a rich 7th / 9th chord voicing for a given scale degree with voice-leading
 * centered around MIDI note 60 (C4).
 */
export function buildChordVoicing(
  root: number,
  scaleName: string,
  degree: number,
  options: { seventh?: boolean; ninth?: boolean; spread?: boolean; baseOctave?: number } = {}
): number[] {
  const baseOct = options.baseOctave ?? 3;
  const degrees = [degree, degree + 2, degree + 4];
  if (options.seventh ?? true) degrees.push(degree + 6);
  if (options.ninth) degrees.push(degree + 8);

  const notes = degrees.map((d) => scalePitch(root, scaleName, d, baseOct));
  // Voice-lead upper voices close to C4..G4 range
  const rootNote = notes[0];
  const upper = notes.slice(1).map((n) => {
    let v = n;
    while (v < 55) v += 12;
    while (v > 76) v -= 12;
    return v;
  });

  if (options.spread) {
    return [rootNote, ...upper.sort((a, b) => a - b)];
  }
  return [rootNote, ...upper.sort((a, b) => a - b)];
}

export interface ProgressionSpec {
  degrees: number[];
  beatsPerChord: number;
  style: 'sustained' | 'syncopated' | 'stabs' | 'lofi_strum' | 'house_chords' | 'arp';
}

export function getGenreProgression(genre: string, scale: string): ProgressionSpec {
  switch (genre) {
    case 'lofi':
    case 'neosoul':
      return {
        degrees: scale === 'major' ? [1, 4, 0, 5] : [0, 3, 5, 4], // ii-V-I-vi or i-iv-VI-v
        beatsPerChord: 4,
        style: 'lofi_strum',
      };
    case 'house':
    case 'deep_house':
      return {
        degrees: [0, 5, 3, 4], // i - VI - iv - v
        beatsPerChord: 4,
        style: 'house_chords',
      };
    case 'synthwave':
      return {
        degrees: [0, 5, 2, 6], // i - VI - III - VII
        beatsPerChord: 4,
        style: 'sustained',
      };
    case 'trap':
    case 'hiphop':
      return {
        degrees: [0, 5, 0, 4],
        beatsPerChord: 4,
        style: 'syncopated',
      };
    case 'ambient':
    case 'cinematic':
      return {
        degrees: [0, 3, 5, 2],
        beatsPerChord: 8,
        style: 'sustained',
      };
    case 'pop':
    case 'indie':
      return {
        degrees: scale === 'major' ? [0, 4, 5, 3] : [0, 5, 2, 6], // I-V-vi-IV
        beatsPerChord: 4,
        style: 'syncopated',
      };
    default:
      return {
        degrees: [0, 5, 3, 4],
        beatsPerChord: 4,
        style: 'lofi_strum',
      };
  }
}

export function generateChordNotes(
  root: number,
  scale: string,
  totalBeats: number,
  spec: ProgressionSpec,
  variation = 0
): NoteDraft[] {
  const notes: NoteDraft[] = [];
  const { degrees, beatsPerChord, style } = spec;
  let beat = 0;
  let idx = 0;

  while (beat < totalBeats - 0.001) {
    const deg = degrees[idx % degrees.length];
    const dur = Math.min(beatsPerChord, totalBeats - beat);
    const chord = buildChordVoicing(root, scale, deg, {
      seventh: true,
      ninth: style === 'lofi_strum' || variation > 0,
      baseOctave: 3,
    });

    if (style === 'lofi_strum') {
      // Gentle micro-rolled electric piano voicing + anticipating ghost hit
      chord.forEach((pitch, i) => {
        const roll = i * 0.035;
        if (beat + roll < totalBeats) {
          notes.push({
            pitch,
            startBeat: beat + roll,
            lengthBeats: Math.max(0.5, dur - 0.25 - roll),
            velocity: Math.min(115, 76 + (i === 0 ? 10 : i * 4)),
          });
        }
      });
      // Soft rhythmic push on beat + 2.5 if chord >= 4 beats
      if (dur >= 3.5 && (idx % 2 === 1 || variation > 0)) {
        chord.slice(1).forEach((pitch, i) => {
          notes.push({
            pitch,
            startBeat: beat + 2.5 + i * 0.02,
            lengthBeats: 1.0,
            velocity: 62 + i * 3,
          });
        });
      }
    } else if (style === 'house_chords') {
      // Classic syncopated house chord stabs: 0, 0.75, 1.5, 2.5, 3.25
      const hits = [
        { offset: 0, len: 0.45, vel: 96 },
        { offset: 0.75, len: 0.4, vel: 82 },
        { offset: 1.5, len: 0.55, vel: 90 },
        { offset: 2.5, len: 0.45, vel: 85 },
        { offset: 3.25, len: 0.45, vel: 78 },
      ];
      for (const h of hits) {
        if (beat + h.offset < totalBeats && h.offset < dur) {
          for (const pitch of chord) {
            notes.push({
              pitch,
              startBeat: beat + h.offset,
              lengthBeats: Math.min(h.len, totalBeats - (beat + h.offset)),
              velocity: h.vel,
            });
          }
        }
      }
    } else if (style === 'syncopated') {
      const hits = [
        { offset: 0, len: 1.5, vel: 92 },
        { offset: 1.75, len: 0.75, vel: 78 },
        { offset: 2.5, len: 1.35, vel: 86 },
      ];
      for (const h of hits) {
        if (beat + h.offset < totalBeats && h.offset < dur) {
          for (const pitch of chord) {
            notes.push({
              pitch,
              startBeat: beat + h.offset,
              lengthBeats: Math.min(h.len, totalBeats - (beat + h.offset)),
              velocity: h.vel,
            });
          }
        }
      }
    } else if (style === 'arp') {
      const step = 0.25;
      const steps = Math.floor(dur / step);
      for (let s = 0; s < steps; s++) {
        const pitch = chord[s % chord.length] + (s >= chord.length && s % 2 === 1 ? 12 : 0);
        notes.push({
          pitch,
          startBeat: beat + s * step,
          lengthBeats: step * 0.85,
          velocity: 78 + (s % 4 === 0 ? 18 : 0),
        });
      }
    } else {
      // Sustained pad / lush voicing
      for (const pitch of chord) {
        notes.push({
          pitch,
          startBeat: beat,
          lengthBeats: Math.max(0.5, dur - 0.08),
          velocity: 82,
        });
      }
    }

    beat += beatsPerChord;
    idx++;
  }

  return notes;
}

export function generateBassline(
  root: number,
  scale: string,
  totalBeats: number,
  spec: ProgressionSpec,
  genre: string
): NoteDraft[] {
  const notes: NoteDraft[] = [];
  const { degrees, beatsPerChord } = spec;
  let beat = 0;
  let idx = 0;

  while (beat < totalBeats - 0.001) {
    const deg = degrees[idx % degrees.length];
    const nextDeg = degrees[(idx + 1) % degrees.length];
    const dur = Math.min(beatsPerChord, totalBeats - beat);
    const rootPitch = scalePitch(root, scale, deg, 1);
    const fifthPitch = scalePitch(root, scale, deg + 4, 1);
    const octPitch = rootPitch + 12;
    const approachPitch = scalePitch(root, scale, nextDeg, 1) - 1;

    if (genre === 'house' || genre === 'deep_house') {
      // Rolling offbeat + syncopated house bass
      const pattern = [
        { o: 0.0, l: 0.4, p: rootPitch, v: 108 },
        { o: 0.75, l: 0.4, p: rootPitch, v: 94 },
        { o: 1.5, l: 0.45, p: octPitch, v: 98 },
        { o: 2.0, l: 0.4, p: rootPitch, v: 104 },
        { o: 2.75, l: 0.4, p: fifthPitch, v: 92 },
        { o: 3.5, l: 0.4, p: octPitch, v: 96 },
      ];
      for (const step of pattern) {
        if (step.o < dur && beat + step.o < totalBeats) {
          notes.push({
            pitch: step.p,
            startBeat: beat + step.o,
            lengthBeats: step.l,
            velocity: step.v,
          });
        }
      }
    } else if (genre === 'synthwave') {
      // Classic driving 8th-note synthwave bass
      for (let o = 0; o < dur; o += 0.5) {
        const isAccent = o % 1 === 0;
        notes.push({
          pitch: o === dur - 0.5 ? fifthPitch : rootPitch,
          startBeat: beat + o,
          lengthBeats: 0.38,
          velocity: isAccent ? 105 : 86,
        });
      }
    } else if (genre === 'trap' || genre === 'hiphop') {
      // Deep 808-style sustained hits with octave glide
      const hits = [
        { o: 0.0, l: 1.5, p: rootPitch, v: 112 },
        { o: 1.75, l: 0.75, p: rootPitch, v: 96 },
        { o: 2.75, l: 1.0, p: fifthPitch, v: 104 },
      ];
      for (const h of hits) {
        if (h.o < dur && beat + h.o < totalBeats) {
          notes.push({ pitch: h.p, startBeat: beat + h.o, lengthBeats: h.l, velocity: h.v });
        }
      }
    } else {
      // Warm groove bass (lo-fi / neo-soul / indie / pop)
      const hits = [
        { o: 0.0, l: 1.25, p: rootPitch, v: 102 },
        { o: 1.5, l: 0.75, p: fifthPitch, v: 88 },
        { o: 2.5, l: 0.9, p: rootPitch, v: 96 },
        { o: 3.5, l: 0.42, p: idx % 2 === 1 ? approachPitch : octPitch, v: 84 },
      ];
      for (const h of hits) {
        if (h.o < dur && beat + h.o < totalBeats) {
          notes.push({ pitch: h.p, startBeat: beat + h.o, lengthBeats: h.l, velocity: h.v });
        }
      }
    }

    beat += beatsPerChord;
    idx++;
  }

  return notes;
}

export function generateMelody(
  root: number,
  scale: string,
  totalBeats: number,
  spec: ProgressionSpec,
  density: 'sparse' | 'medium' | 'active' = 'medium'
): NoteDraft[] {
  const notes: NoteDraft[] = [];
  const motifOffsets =
    density === 'sparse'
      ? [
          { o: 0.5, l: 1.25, degOff: 4, vel: 86 },
          { o: 2.0, l: 1.5, degOff: 2, vel: 92 },
        ]
      : density === 'active'
        ? [
            { o: 0.0, l: 0.5, degOff: 4, vel: 92 },
            { o: 0.5, l: 0.5, degOff: 5, vel: 84 },
            { o: 1.0, l: 0.75, degOff: 7, vel: 98 },
            { o: 2.0, l: 0.5, degOff: 6, vel: 88 },
            { o: 2.5, l: 0.5, degOff: 4, vel: 86 },
            { o: 3.0, l: 0.85, degOff: 2, vel: 90 },
          ]
        : [
            { o: 0.0, l: 0.75, degOff: 4, vel: 90 },
            { o: 1.0, l: 0.5, degOff: 6, vel: 84 },
            { o: 1.5, l: 1.0, degOff: 7, vel: 96 },
            { o: 2.75, l: 0.5, degOff: 5, vel: 82 },
            { o: 3.25, l: 0.65, degOff: 4, vel: 88 },
          ];

  const bars = Math.ceil(totalBeats / 4);
  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * 4;
    const chordDeg = spec.degrees[bar % spec.degrees.length];
    const answerShift = bar % 2 === 1 ? -1 : 0;
    const phraseEnd = bar % 4 === 3;

    for (const m of motifOffsets) {
      if (phraseEnd && m.o > 2.2) continue; // Let the melody breathe at phrase boundary
      const start = barStart + m.o;
      if (start >= totalBeats) continue;
      const pitch = scalePitch(root, scale, chordDeg + m.degOff + answerShift, 4);
      notes.push({
        pitch,
        startBeat: start,
        lengthBeats: Math.min(phraseEnd && m.o >= 1.5 ? 1.75 : m.l, totalBeats - start),
        velocity: m.vel,
      });
    }
  }
  return notes;
}

export function generateDrumGroove(genre: string, totalBeats: number, swing = 0): NoteDraft[] {
  const notes: NoteDraft[] = [];
  const bars = Math.ceil(totalBeats / 4);

  const swingOffset = (pos: number): number => {
    // Apply swing to offbeat 16ths / 8ths
    const frac = pos % 0.5;
    if (Math.abs(frac - 0.25) < 0.01) return swing * 0.08;
    return 0;
  };

  for (let bar = 0; bar < bars; bar++) {
    const base = bar * 4;
    const isFillBar = bar % 4 === 3;

    if (genre === 'house' || genre === 'deep_house') {
      // Four-on-the-floor kick
      for (let b = 0; b < 4; b++) {
        notes.push({ pitch: DRUM_MAP.kick, startBeat: base + b, lengthBeats: 0.25, velocity: 118 });
      }
      // Clap/snare on 2 & 4
      notes.push({ pitch: DRUM_MAP.clap, startBeat: base + 1, lengthBeats: 0.25, velocity: 105 });
      notes.push({ pitch: DRUM_MAP.clap, startBeat: base + 3, lengthBeats: 0.25, velocity: 108 });
      // Crisp offbeat open hi-hat + 16th closed hats
      for (let b = 0; b < 4; b++) {
        notes.push({ pitch: DRUM_MAP.openHat, startBeat: base + b + 0.5, lengthBeats: 0.3, velocity: 92 });
        notes.push({ pitch: DRUM_MAP.closedHat, startBeat: base + b + 0.25 + swingOffset(0.25), lengthBeats: 0.15, velocity: 64 });
        notes.push({ pitch: DRUM_MAP.closedHat, startBeat: base + b + 0.75 + swingOffset(0.75), lengthBeats: 0.15, velocity: 70 });
      }
      if (isFillBar) {
        notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 3.5, lengthBeats: 0.2, velocity: 88 });
        notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 3.75, lengthBeats: 0.2, velocity: 96 });
      }
    } else if (genre === 'trap') {
      // Half-time snare on beat 3 (offset 2.0)
      const kicks = [0.0, 0.75, 2.5, 3.25];
      for (const k of kicks) {
        notes.push({ pitch: DRUM_MAP.kick, startBeat: base + k, lengthBeats: 0.3, velocity: 118 });
      }
      notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 2.0, lengthBeats: 0.25, velocity: 112 });
      notes.push({ pitch: DRUM_MAP.clap, startBeat: base + 2.0, lengthBeats: 0.25, velocity: 95 });
      // 8th hats with trap 32nd-note roll on beat 3.5
      for (let s = 0; s < 4; s += 0.5) {
        notes.push({ pitch: DRUM_MAP.closedHat, startBeat: base + s, lengthBeats: 0.15, velocity: 84 });
      }
      if (bar % 2 === 1) {
        for (let r = 0; r < 4; r++) {
          notes.push({ pitch: DRUM_MAP.closedHat, startBeat: base + 3.5 + r * 0.125, lengthBeats: 0.1, velocity: 72 + r * 6 });
        }
      }
    } else if (genre === 'synthwave') {
      // Punchy 80s driving beat
      for (const k of [0, 1.5, 2, 2.5]) {
        notes.push({ pitch: DRUM_MAP.kick, startBeat: base + k, lengthBeats: 0.25, velocity: 116 });
      }
      notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 1, lengthBeats: 0.3, velocity: 114 });
      notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 3, lengthBeats: 0.3, velocity: 116 });
      for (let h = 0; h < 4; h += 0.5) {
        notes.push({ pitch: DRUM_MAP.closedHat, startBeat: base + h, lengthBeats: 0.18, velocity: h % 1 === 0 ? 88 : 70 });
      }
      if (isFillBar) {
        notes.push({ pitch: DRUM_MAP.highTom, startBeat: base + 3.25, lengthBeats: 0.25, velocity: 98 });
        notes.push({ pitch: DRUM_MAP.midTom, startBeat: base + 3.5, lengthBeats: 0.25, velocity: 102 });
        notes.push({ pitch: DRUM_MAP.lowTom, startBeat: base + 3.75, lengthBeats: 0.25, velocity: 108 });
      }
    } else {
      // Swung Boom-Bap / Lo-Fi / Neo-Soul groove
      const effSwing = swing > 0 ? swing : 0.38;
      const kicks = bar % 2 === 0 ? [0.0, 1.75, 2.5] : [0.0, 0.75, 2.5, 3.5];
      for (const k of kicks) {
        const sw = Math.abs((k % 0.5) - 0.25) < 0.01 ? effSwing * 0.08 : 0;
        notes.push({ pitch: DRUM_MAP.kick, startBeat: base + k + sw, lengthBeats: 0.3, velocity: k === 0 ? 114 : 98 });
      }
      // Laid-back snare slightly behind the beat
      notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 1.02, lengthBeats: 0.25, velocity: 102 });
      notes.push({ pitch: DRUM_MAP.snare, startBeat: base + 3.02, lengthBeats: 0.25, velocity: 106 });
      // Ghost rimshot
      notes.push({ pitch: DRUM_MAP.rim, startBeat: base + 2.75 + effSwing * 0.07, lengthBeats: 0.15, velocity: 58 });
      // Swung 8th hi-hats with human velocity curve
      for (let h = 0; h < 8; h++) {
        const isOff = h % 2 === 1;
        const pos = base + h * 0.5 + (isOff ? effSwing * 0.12 : 0);
        const pitch = isFillBar && h === 7 ? DRUM_MAP.openHat : DRUM_MAP.closedHat;
        notes.push({
          pitch,
          startBeat: pos,
          lengthBeats: pitch === DRUM_MAP.openHat ? 0.35 : 0.18,
          velocity: isOff ? 64 : 84,
        });
      }
    }

    if (bar === 0) {
      notes.push({ pitch: DRUM_MAP.crash, startBeat: 0, lengthBeats: 1.5, velocity: 92 });
    }
  }

  return notes.filter((n) => n.startBeat < totalBeats - 0.01);
}
