import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChordVoicing,
  generateBassline,
  generateChordNotes,
  generateDrumGroove,
  generateMelody,
  getGenreProgression,
  parseKeyFromText,
} from '../src/agent/musicTheory.js';
import { STUDIO_TOOLS } from '../src/agent/tools.js';

test('parseKeyFromText accurately extracts musical keys and scales', () => {
  assert.deepEqual(parseKeyFromText('Sketch a lo-fi beat in D minor at 88 BPM'), { root: 2, scale: 'minor' });
  assert.deepEqual(parseKeyFromText('Create a track in F# major'), { root: 6, scale: 'major' });
  assert.deepEqual(parseKeyFromText('Warm groove in Bb dorian'), { root: 10, scale: 'dorian' });
  assert.equal(parseKeyFromText('Make the drums louder'), null);
});

test('chord voicings and progressions stay in musical range', () => {
  const chord = buildChordVoicing(2, 'minor', 0, { seventh: true, ninth: true });
  assert.equal(chord.length, 5);
  for (const p of chord) {
    assert.ok(p >= 36 && p <= 84, `Pitch ${p} out of expected range`);
  }
  const spec = getGenreProgression('lofi', 'minor');
  const notes = generateChordNotes(2, 'minor', 16, spec);
  assert.ok(notes.length >= 16, 'Expected at least 16 chord notes over 4 bars');
});

test('bassline, melody, and drum grooves generate valid MIDI notes', () => {
  const spec = getGenreProgression('house', 'minor');
  const bass = generateBassline(9, 'minor', 16, spec, 'house');
  const melody = generateMelody(9, 'minor', 16, spec, 'medium');
  const drums = generateDrumGroove('house', 16, 0.15);

  assert.ok(bass.length >= 20);
  assert.ok(melody.length >= 12);
  assert.ok(drums.length >= 40);

  for (const n of [...bass, ...melody, ...drums]) {
    assert.ok(n.pitch >= 0 && n.pitch <= 127);
    assert.ok(n.startBeat >= 0 && n.startBeat < 16);
    assert.ok(n.lengthBeats > 0);
    assert.ok(n.velocity >= 1 && n.velocity <= 127);
  }
});

test('studio agent tools expose complete DAW surface', () => {
  const names = new Set(STUDIO_TOOLS.map((t) => t.name));
  for (const expected of [
    'get_session_summary',
    'set_session_settings',
    'create_track',
    'create_midi_clip',
    'create_audio_clip',
    'edit_clip',
    'split_clip',
    'transform_midi_clip',
    'add_fx_plugin',
  ]) {
    assert.ok(names.has(expected), `Missing tool ${expected}`);
  }
});
