import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tempo = 80;
const secondsPerBeat = 60 / tempo;
const title = 'Light Through Blinds';
const defaultOutput = join(dirname(fileURLToPath(import.meta.url)), 'output');
const chords = [
  ['Fm9', [56, 60, 63, 67], 41],
  ['Dbmaj9', [53, 56, 60, 63], 37],
  ['Abmaj9/C', [56, 58, 63, 67], 36],
  ['Eb6/9', [55, 58, 60, 65], 39],
  ['Bbm9', [53, 56, 60, 61], 34],
  ['Cm7', [55, 58, 63, 67], 36],
  ['Dbmaj7', [53, 56, 60, 65], 37],
  ['C7b9', [52, 55, 58, 61], 36],
];
const sections = [
  { name: 'Intro', color: '#9382b4', cells: [0, 1, 0, 3] },
  { name: 'Verse I', color: '#668f9e', cells: [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3] },
  { name: 'Hook I', color: '#dc8e68', cells: [4, 5, 6, 7, 0, 2, 1, 3] },
  { name: 'Verse II', color: '#668f9e', cells: [0, 1, 2, 3, 0, 5, 6, 7] },
  { name: 'Bridge', color: '#a27ca0', cells: [4, 4, 5, 5, 6, 6, 7, 7] },
  { name: 'Final hook', color: '#dc8e68', cells: [4, 5, 6, 7, 0, 2, 1, 3, 4, 5, 6, 7] },
  { name: 'Outro', color: '#9382b4', cells: [0, 1, 2, 0] },
];

const note = (pitch, startBeat, lengthBeats, velocity) => ({ pitch, startBeat, lengthBeats, velocity });

async function addTrack(edit, name, type, instrumentPreset, color, volumeDb, pan = 0) {
  const { track } = await edit.addTrack({ name, type, instrumentPreset, color });
  await edit.updateTrack(track.id, { volumeDb, pan });
  return track.id;
}

async function midi(edit, trackId, name, startBeat, lengthBeats, notes) {
  if (notes.length) await edit.addMidiClip(trackId, { name, startBeat, lengthBeats, notes });
}

async function audio(edit, trackId, sourceFile, name, startBeat, lengthBeats, patch) {
  const { clip } = await edit.addAudioClip(trackId, { name, sourceFile, startBeat, lengthBeats });
  if (Object.keys(patch).length) await edit.updateClip(clip.id, patch);
}

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: 'inherit' });
}

function sessionOptions(name) {
  return { name, tempo, keyRoot: 5, keyScale: 'minor' };
}

async function buildSource(studio, output) {
  await studio.newSession(sessionOptions(`${title} — Sample source`));
  await studio.transaction({ title: 'Perform original Rhodes and bell phrase' }, async edit => {
    const keys = await addTrack(edit, 'Close Rhodes', 'midi', 'rhodes', '#c28d68', -9, -0.11);
    const bell = await addTrack(edit, 'Tine reflections', 'midi', 'fm_bell', '#9c8cbc', -19, 0.23);
    await edit.addPlugin(keys, 'reverb');
    for (const [index, [name, voicing]] of [...chords, chords[0]].entries()) {
      const start = index * 4;
      const attacks = [0, 0.019, 0.045, 0.071];
      const held = voicing.map((pitch, voice) => note(pitch, attacks[voice], 1.39 - attacks[voice], [68, 59, 62, 69][voice]));
      const answers = [
        note(voicing[1], 1.77, 0.39, 42),
        note(voicing[3], 1.82, 0.57, 46),
        note(voicing[index % 2 ? 2 : 3], 2.68, 0.63, 49),
      ];
      await midi(edit, keys, name, start, 4, index === 8
        ? voicing.map((pitch, voice) => note(pitch, attacks[voice], 2.85 - attacks[voice], 60))
        : [...held, ...answers]);
      if (index % 2 === 0) {
        await midi(edit, bell, 'Tine reflections', start, 4, [
          note(voicing[3] + 12, 0.105, 0.31, 53),
          note(voicing[2] + 12, 2.73, 0.39, 40),
        ]);
      }
    }
  });
  await studio.saveSession(join(output, 'Sample Source.tracktionedit'));
  const source = join(output, 'media', 'Keys - original performance.wav');
  await studio.renderWav(source, { startBeat: 0, endBeat: 40 });
  return source;
}

function resample(source, output) {
  const media = join(output, 'media');
  const pressed = join(media, 'Keys - pressed tape.wav');
  const veiled = join(media, 'Keys - veiled tape.wav');
  ffmpeg(['-i', source, '-af',
    'highpass=f=115,lowpass=f=5600,acompressor=threshold=0.18:ratio=2.0:attack=20:release=120',
    '-c:a', 'pcm_s24le', pressed]);
  ffmpeg(['-i', pressed, '-af', 'lowpass=f=1330,treble=g=-2',
    '-c:a', 'pcm_s24le', veiled]);
  const swells = new Map();
  for (const cell of [0, 4, 5, 6, 7]) {
    const path = join(media, `Keys - reverse swell ${cell + 1}.wav`);
    ffmpeg(['-ss', String(cell * 3), '-t', '1.0125', '-i', pressed,
      '-af', 'areverse,highpass=f=240,lowpass=f=2650,afade=t=in:d=0.22,afade=t=out:st=0.96:d=0.0525',
      '-c:a', 'pcm_s24le', path]);
    swells.set(cell, path);
  }
  return { pressed, veiled, swells };
}

function groove(bar, section, lastBar) {
  const offset = bar * 4;
  const kick = [];
  const backbeat = [];
  const hats = [];
  const bass = [];
  const bell = [];
  const to = (part, pitch, beat, len, velocity) => part.push(note(pitch, offset + beat, len, velocity));
  const isHook = section.name.includes('ook');
  const isBridge = section.name === 'Bridge';
  const isOutro = section.name === 'Outro';
  const isIntro = section.name === 'Intro';
  const [, voicing, root] = chords[section.cells[bar]];
  const nextRoot = chords[section.cells[bar + 1] ?? 0][2];
  const finalBreak = section.name === 'Final hook' && bar === 11;

  if (isIntro && bar < 3 || isOutro && bar > 1) return { kick, backbeat, hats, bass, bell };
  if (isOutro || isIntro) {
    to(backbeat, 37, 3.052, 0.17, 62);
    to(hats, 42, 3.544, 0.14, 50);
    if (isOutro) to(bass, root, 0.06, 2.4, 73);
    if (isIntro) to(kick, 36, 3.76, 0.18, 78);
    return { kick, backbeat, hats, bass, bell };
  }

  if (finalBreak) {
    to(kick, 36, 0, 0.21, 93);
    to(bass, root, 0.015, 1.28, 83);
    to(backbeat, 37, 1.047, 0.26, 70);
    return { kick, backbeat, hats, bass, bell };
  }

  const kickPattern = isBridge ? (bar % 2 ? [0, 2.78] : [0]) : [
    [0, 1.727, 2.526],
    [0, 2.273, 2.76],
    [0, 1.52, 2.529],
    [0, 1.727, 3.766],
  ][bar % 4];
  kickPattern.forEach((beat, index) => to(kick, 36, beat, 0.19, [107, 91, 97][index] - (isBridge ? 14 : 0)));
  for (const beat of isBridge ? [2.047] : [1.045, 3.05]) {
    to(backbeat, isBridge ? 37 : 38, beat, 0.24, isBridge ? 73 : 91);
    if (isHook) to(backbeat, 39, beat + 0.024, 0.25, 61);
  }
  if (bar % 4 === 2 && !isBridge) to(backbeat, 37, 2.824, 0.13, 42);
  const hatBeats = isBridge ? [0.557, 2.557, 3.56] :
    isHook ? [0.015, 0.554, 1.254, 1.553, 2.03, 2.554, 3.555] : [0.555, 1.557, 2.02, 2.555, 3.557];
  hatBeats.forEach((beat, index) => {
    const open = isHook && bar % 2 === 1 && beat > 3;
    to(hats, open ? 46 : 42, beat, open ? 0.28 : 0.12, [69, 51, 58, 45, 61, 47, 67][index]);
  });
  if (isHook && bar % 4 === 3) {
    to(hats, 42, 3.77, 0.09, 47);
    to(hats, 56, 3.873, 0.09, 47);
  }
  if (isBridge) {
    to(bass, root, 0.023, bar % 2 ? 2.21 : 3.34, 76);
  } else {
    to(bass, root, 0.016, bar % 2 ? 1.69 : 1.35, isHook ? 95 : 86);
    to(bass, bar % 4 === 2 ? root + 12 : root, bar % 2 ? 2.275 : 1.743, bar % 2 ? 0.91 : 0.63, 80);
    if (bar % 2 === 0) to(bass, root, 2.55, 0.89, 85);
    if (bar % 4 === 3 && !lastBar) to(bass, nextRoot + (nextRoot > 38 ? -1 : 2), 3.62, 0.29, 71);
  }
  if (isHook && bar % 4 === 0) {
    const motif = [79, 75, 72, 70];
    motif.forEach((pitch, index) => to(bell, pitch, [0.72, 1.08, 1.81, 2.58][index],
      [0.21, 0.52, 0.44, 0.68][index], [57, 64, 56, 50][index]));
  }
  if (isHook && bar % 4 === 1) {
    [68, 72, 77].forEach((pitch, index) => to(bell, pitch, [1.54, 2.29, 3.05][index], 0.34, [49, 56, 59][index]));
  }
  if (isBridge && bar % 2 === 1) to(bell, voicing[2] + 12, 2.54, 0.72, 44);
  if (section.name === 'Verse II' && bar % 4 === 2) {
    to(bell, voicing[3] + 12, 2.725, 0.45, 41);
  }
  return { kick, backbeat, hats, bass, bell };
}

async function arrange(studio, files) {
  await studio.newSession(sessionOptions(title));
  const setup = await studio.transaction({ title: 'Set up the resampled arrangement and mixer' }, async edit => {
    await edit.updateSession({ masterVolumeDb: 4.5 });
    const tape = await addTrack(edit, 'Rhodes tape chops', 'audio', 'none', '#c28d68', 0);
    const reverse = await addTrack(edit, 'Reverse swells', 'audio', 'none', '#a489ab', -8, -0.23);
    const sub = await addTrack(edit, 'Sub bass', 'midi', 'sub_bass', '#ae7e9e', -14);
    const kick = await addTrack(edit, 'Kick', 'drums', 'drum_kit_lofi', '#ae786d', -9);
    const backbeat = await addTrack(edit, 'Snare, clap and rim', 'drums', 'drum_kit_lofi', '#ca9380', -10, 0.07);
    const hats = await addTrack(edit, 'Hats and percussion', 'drums', 'drum_kit_lofi', '#ada17c', -13, -0.21);
    const bell = await addTrack(edit, 'High bell answers', 'midi', 'fm_bell', '#898fba', -15, 0.21);
    return { tape, reverse, sub, kick, backbeat, hats, bell };
  });
  const tracks = setup.result;
  let sectionStart = 0;
  for (const [sectionIndex, section] of sections.entries()) {
    const length = section.cells.length * 4;
    console.error(`Arranging ${section.name} at bar ${sectionStart / 4 + 1}`);
    await studio.transaction({ title: `Arrange ${section.name}` }, async edit => {
      await edit.addMarker(section.name, sectionStart, section.color);
      const parts = { kick: [], backbeat: [], hats: [], bass: [], bell: [] };
      for (const [bar, cell] of section.cells.entries()) {
        const startBeat = sectionStart + bar * 4;
        const lastBar = bar === section.cells.length - 1;
        const isEnding = section.name === 'Outro' && lastBar;
        const bridge = section.name === 'Bridge';
        const veil = bridge || section.name === 'Intro' && bar < 2 || section.name === 'Outro' && bar > 0;
        const stutter = !isEnding && (section.name === 'Verse II' && bar % 4 === 2 ||
          section.name === 'Final hook' && bar % 4 === 2);
        const lastHit = section.name === 'Final hook' && lastBar;
        const sourceFile = veil ? files.veiled : files.pressed;
        const [name] = chords[cell];
        const startNudge = bridge && bar % 2 === 1 ? 0.37 : 0;
        const clipLength = isEnding ? 7.8 : lastHit ? 1.46 : stutter ? 2.56 : 3.91 - startNudge;
        await audio(edit, tracks.tape, sourceFile, isEnding ? 'Fm9 • release' : `${name} • ${veil ? 'veiled' : 'tape'}`,
          startBeat + startNudge, clipLength, {
            offsetSeconds: isEnding ? 24 : cell * 4 * secondsPerBeat,
            fadeInBeats: isEnding ? 0.03 : 0.018,
            fadeOutBeats: isEnding ? 2.4 : lastHit ? 0.62 : 0.17,
            gainDb: veil ? -0.6 : section.name === 'Verse I' ? -1.35 : 0,
          });
        if (stutter) {
          for (const [beat, duration, gain] of [[2.83, 0.32, -1.4], [3.34, 0.45, -3.3]]) {
            await audio(edit, tracks.tape, files.pressed, `${name} • retrigger`, startBeat + beat, duration,
              { offsetSeconds: cell * 3 + 0.026, fadeInBeats: 0.017, fadeOutBeats: 0.109, gainDb: gain });
          }
        }
        const swellCell = lastBar ? sections[sectionIndex + 1]?.cells[0]
          : bridge && bar % 2 === 1 ? section.cells[bar + 1] : undefined;
        if (!isEnding && !lastHit && files.swells.has(swellCell)) {
          await audio(edit, tracks.reverse, files.swells.get(swellCell), 'Reverse pickup', startBeat + 2.65, 1.35, {});
        }
        const pocket = groove(bar, section, lastBar);
        for (const part of Object.keys(parts)) parts[part].push(...pocket[part]);
      }
      await midi(edit, tracks.sub, `${section.name} • bass`, sectionStart, length, parts.bass);
      await midi(edit, tracks.kick, `${section.name} • kick`, sectionStart, length, parts.kick);
      await midi(edit, tracks.backbeat, `${section.name} • backbeat`, sectionStart, length, parts.backbeat);
      await midi(edit, tracks.hats, `${section.name} • hats`, sectionStart, length, parts.hats);
      await midi(edit, tracks.bell, `${section.name} • answers`, sectionStart, length, parts.bell);
    });
    sectionStart += length;
  }
  return sectionStart + 4;
}

export default async function (studio, [directory]) {
  const output = directory ? resolve(directory) : defaultOutput;
  await mkdir(join(output, 'media'), { recursive: true });
  // The script replaces the active session. Use a dedicated engine for the example.
  console.error('Rendering the original nine-bar Rhodes source');
  const source = await buildSource(studio, output);
  const files = resample(source, output);
  const endBeat = await arrange(studio, files);
  await studio.updateSession({ loopEnabled: false, loopStartBeat: 0, loopEndBeat: endBeat });
  const sessionPath = join(output, `${title}.tracktionedit`);
  const wav = join(output, `${title}.wav`);
  const mp3 = join(output, `${title}.mp3`);
  console.error('Saving the editable session and rendering the complete song');
  const { session } = await studio.saveSession(sessionPath);
  await studio.renderWav(wav, { endBeat });
  ffmpeg(['-i', wav, '-c:a', 'libmp3lame', '-q:a', '2', '-metadata', `title=${title}`, mp3]);
  const result = {
    title, tempo, key: 'F minor', bars: 56,
    durationSeconds: endBeat * secondsPerBeat,
    source, sessionPath, wav, mp3,
    tracks: session.tracks.map(track => ({ name: track.name, clips: track.clips.length })),
  };
  await writeFile(join(output, 'production.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
