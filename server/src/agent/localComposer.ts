import { EngineClient } from '../engineClient.js';
import { AgentToolCallLog, SessionState, Track } from '../types.js';
import { executeStudioTool } from './tools.js';
import {
  generateBassline,
  generateChordNotes,
  generateDrumGroove,
  generateMelody,
  getGenreProgression,
  NOTE_NAMES,
  parseKeyFromText,
} from './musicTheory.js';

function detectGenre(text: string): string {
  const lower = text.toLowerCase();
  if (/(deep\s*house|house|edm|club|four[- ]on[- ]the[- ]floor|4[- ]on[- ]the[- ]floor)/.test(lower)) return 'house';
  if (/(synthwave|retro|80s|outrun|cyberpunk)/.test(lower)) return 'synthwave';
  if (/(trap|808|drill)/.test(lower)) return 'trap';
  if (/(ambient|cinematic|chillout|drone|soundscape)/.test(lower)) return 'ambient';
  if (/(pop|indie|upbeat|bright)/.test(lower)) return 'pop';
  if (/(neo[- ]?soul|jazz|rnb|r&b)/.test(lower)) return 'neosoul';
  return 'lofi';
}

function defaultTempoForGenre(genre: string): number {
  switch (genre) {
    case 'house': return 124;
    case 'synthwave': return 106;
    case 'trap': return 138;
    case 'ambient': return 76;
    case 'pop': return 114;
    case 'neosoul': return 84;
    default: return 88;
  }
}

function parseTempo(text: string): number | null {
  const m = text.match(/(\d{2,3})\s*bpm\b/i) ?? text.match(/\btempo\s*(?:to|at|=)?\s*(\d{2,3})\b/i);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 40 && v <= 240 ? v : null;
}

function parseBars(text: string): number | null {
  const m = text.match(/\b(\d{1,2})[- ]*bars?\b/i);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 1 && v <= 32 ? v : null;
}

function findTargetTracks(session: SessionState, lower: string): Track[] {
  const matches: Track[] = [];
  for (const t of session.tracks) {
    const tn = t.name.toLowerCase();
    if (lower.includes(tn)) {
      matches.push(t);
      continue;
    }
    if (/(drum|beat|kick|snare|hat|perc)/.test(lower) && (t.type === 'drums' || /drum|beat/.test(tn))) matches.push(t);
    else if (/(bass|sub|808)/.test(lower) && /bass|sub|808/.test(tn)) matches.push(t);
    else if (/(key|rhodes|piano|chord)/.test(lower) && /key|rhodes|piano|chord/.test(tn)) matches.push(t);
    else if (/(lead|melody|hook|pluck|synth)/.test(lower) && /lead|melody|hook|pluck|synth/.test(tn)) matches.push(t);
    else if (/(pad|atmos|ambient|string)/.test(lower) && /pad|atmos|ambient/.test(tn)) matches.push(t);
    else if (/(audio|vinyl|riser|stem|texture)/.test(lower) && t.type === 'audio') matches.push(t);
  }
  return Array.from(new Set(matches));
}

export async function runLocalComposerAgent(
  engine: EngineClient,
  prompt: string
): Promise<{ reply: string; title: string; toolCalls: AgentToolCallLog[] }> {
  const lower = prompt.toLowerCase();
  const toolCalls: AgentToolCallLog[] = [];

  const runTool = async (tool: string, args: Record<string, any>) => {
    const res = await executeStudioTool(engine, tool, args);
    toolCalls.push({ tool, args, resultSummary: res.summary, ok: res.ok });
    return res;
  };

  const { session } = await engine.getSession();
  const notesLog: string[] = [];

  const parsedKey = parseKeyFromText(prompt);
  const parsedTempo = parseTempo(prompt);
  const parsedBars = parseBars(prompt);

  // 1. Check if the user wants a FULL NEW ARRANGEMENT / SKETCH
  const wantsFullSketch =
    /(sketch|create a|build a|make a|compose a|new track|new beat|start a|full arrangement|song idea)/.test(lower) &&
    !/(add a |just add |add reverb|add delay|add eq|add comp|add chorus|add bass|add melody|add lead|add pad|add riser)/.test(lower);

  if (wantsFullSketch) {
    const genre = detectGenre(prompt);
    const bpm = parsedTempo ?? defaultTempoForGenre(genre);
    const keyRoot = parsedKey?.root ?? (genre === 'house' ? 9 : genre === 'synthwave' ? 5 : 2);
    const keyScale = parsedKey?.scale ?? (genre === 'pop' ? 'major' : 'minor');
    const bars = parsedBars ?? 8;
    const totalBeats = bars * 4;
    const spec = getGenreProgression(genre, keyScale);

    // Clear existing tracks for a fresh sketch
    for (const t of session.tracks) {
      await runTool('delete_track', { trackId: t.id });
    }

    await runTool('set_session_settings', {
      tempo: bpm,
      keyRoot,
      keyScale,
      loopEnabled: true,
      loopStartBeat: 0,
      loopEndBeat: totalBeats,
    });

    await runTool('add_section_marker', { name: 'Intro / A', beat: 0, color: '#f59e0b' });
    if (bars >= 8) {
      await runTool('add_section_marker', { name: 'B Section', beat: Math.floor(bars / 2) * 4, color: '#22d3ee' });
    }

    // Drums
    if (genre !== 'ambient') {
      const kit = genre === 'house' ? 'drum_kit_house' : genre === 'trap' ? 'drum_kit_808' : 'drum_kit_lofi';
      const dRes = await runTool('create_track', {
        name: `${genre === 'house' ? 'House' : genre === 'trap' ? '808' : 'Groove'} Drums`,
        type: 'drums',
        instrumentPreset: kit,
        color: '#f43f5e',
      });
      const drumId = (dRes.data as any)?.trackId;
      if (drumId) {
        const drumNotes = generateDrumGroove(genre, totalBeats, genre === 'lofi' || genre === 'neosoul' ? 0.38 : 0.12);
        await runTool('create_midi_clip', {
          trackId: drumId,
          name: `${bars}-Bar Beat`,
          startBeat: 0,
          lengthBeats: totalBeats,
          notes: drumNotes,
        });
        await runTool('add_fx_plugin', { trackId: drumId, type: 'compressor' });
        await runTool('update_track', { trackId: drumId, volumeDb: -1.5 });
      }
    }

    // Chords
    const chordPreset = genre === 'synthwave' || genre === 'ambient' ? 'warm_pad' : 'rhodes';
    const cRes = await runTool('create_track', {
      name: chordPreset === 'warm_pad' ? 'Analog Pad' : 'Warm Rhodes',
      type: 'midi',
      instrumentPreset: chordPreset,
      color: '#f59e0b',
    });
    const chordId = (cRes.data as any)?.trackId;
    if (chordId) {
      const chordNotes = generateChordNotes(keyRoot, keyScale, totalBeats, spec, 1);
      await runTool('create_midi_clip', {
        trackId: chordId,
        name: `${NOTE_NAMES[keyRoot]} ${keyScale} Chords`,
        startBeat: 0,
        lengthBeats: totalBeats,
        notes: chordNotes,
      });
      await runTool('add_fx_plugin', { trackId: chordId, type: 'reverb' });
      await runTool('update_track', { trackId: chordId, volumeDb: -2.8, pan: -0.15 });
    }

    // Bass
    const bassPreset = genre === 'house' || genre === 'synthwave' ? 'synth_bass' : 'sub_bass';
    const bRes = await runTool('create_track', {
      name: bassPreset === 'synth_bass' ? 'Synth Bass' : 'Sub Bass',
      type: 'midi',
      instrumentPreset: bassPreset,
      color: '#22d3ee',
    });
    const bassId = (bRes.data as any)?.trackId;
    if (bassId) {
      const bassNotes = generateBassline(keyRoot, keyScale, totalBeats, spec, genre);
      await runTool('create_midi_clip', {
        trackId: bassId,
        name: 'Bass Groove',
        startBeat: 0,
        lengthBeats: totalBeats,
        notes: bassNotes,
      });
      await runTool('update_track', { trackId: bassId, volumeDb: -2.0 });
    }

    // Lead / Melody
    const leadPreset = genre === 'ambient' || genre === 'lofi' ? 'fm_bell' : 'pluck_lead';
    const lRes = await runTool('create_track', {
      name: leadPreset === 'fm_bell' ? 'Glass Bells' : 'Lead Hook',
      type: 'midi',
      instrumentPreset: leadPreset,
      color: '#a855f7',
    });
    const leadId = (lRes.data as any)?.trackId;
    if (leadId) {
      const startB = bars >= 8 ? Math.floor(bars / 2) * 4 : 0;
      const lenB = totalBeats - startB;
      const melNotes = generateMelody(keyRoot, keyScale, lenB, spec, genre === 'ambient' ? 'sparse' : 'medium');
      await runTool('create_midi_clip', {
        trackId: leadId,
        name: 'Top Melody',
        startBeat: startB,
        lengthBeats: lenB,
        notes: melNotes,
      });
      await runTool('add_fx_plugin', { trackId: leadId, type: 'delay' });
      await runTool('update_track', { trackId: leadId, volumeDb: -4.2, pan: 0.2 });
    }

    // Audio Texture stem
    const aRes = await runTool('create_track', {
      name: genre === 'lofi' ? 'Vinyl Atmosphere' : 'Ambient Texture',
      type: 'audio',
      instrumentPreset: 'none',
      color: '#10b981',
    });
    const audioId = (aRes.data as any)?.trackId;
    if (audioId) {
      await runTool('create_audio_clip', {
        trackId: audioId,
        generateStyle: genre === 'lofi' ? 'vinyl_texture' : 'ambient_stem',
        startBeat: 0,
        bars: Math.min(bars, 8),
      });
      await runTool('update_track', { trackId: audioId, volumeDb: -10.0 });
    }

    const title = `Sketch ${bars}-bar ${genre} in ${NOTE_NAMES[keyRoot]} ${keyScale} @ ${bpm} BPM`;
    return {
      title,
      toolCalls,
      reply: `Sketched a complete **${bars}-bar ${genre}** arrangement in **${NOTE_NAMES[keyRoot]} ${keyScale}** at **${bpm} BPM** using Tracktion Engine's 4OSC synths, Drum Sampler, and insert FX.\n\nPress **Play** to audition, toggle **A / B** in the Change Review panel to compare with your previous session, or open any clip in the Piano Roll to refine individual notes.`,
    };
  }

  // 2. Otherwise, perform targeted incremental studio edits!
  const activeKeyRoot = parsedKey?.root ?? session.keyRoot;
  const activeKeyScale = parsedKey?.scale ?? session.keyScale;
  const sessionGenre = session.tempo >= 118 ? 'house' : session.tempo >= 100 ? 'synthwave' : 'lofi';
  const spec = getGenreProgression(sessionGenre, activeKeyScale);
  const loopBeats = Math.max(8, parsedBars ? parsedBars * 4 : session.loopEndBeat - session.loopStartBeat || 16);

  // Tempo / Key updates
  if (parsedTempo !== null || parsedKey !== null) {
    const patch: Record<string, any> = {};
    if (parsedTempo !== null) {
      patch.tempo = parsedTempo;
      notesLog.push(`Set tempo to **${parsedTempo} BPM**`);
    }
    if (parsedKey !== null) {
      patch.keyRoot = parsedKey.root;
      patch.keyScale = parsedKey.scale;
      notesLog.push(`Set key to **${NOTE_NAMES[parsedKey.root]} ${parsedKey.scale}**`);
    }
    await runTool('set_session_settings', patch);
  }

  // Add melody / counter-melody / lead / bells
  if (/(add|write|compose|create).*(melody|lead|hook|bell|arp|counter|solo|top line)/.test(lower)) {
    const isBell = /(bell|glass|mallet|chime)/.test(lower);
    const isArp = /\barp/.test(lower);
    const preset = isBell ? 'fm_bell' : 'pluck_lead';
    const trackRes = await runTool('create_track', {
      name: isArp ? 'Synth Arp' : isBell ? 'Lo-Fi Bells' : 'Counter Melody',
      type: 'midi',
      instrumentPreset: preset,
      color: '#a855f7',
    });
    const tid = (trackRes.data as any)?.trackId;
    if (tid) {
      const notes = isArp
        ? generateChordNotes(activeKeyRoot, activeKeyScale, loopBeats, { ...spec, style: 'arp' })
        : generateMelody(activeKeyRoot, activeKeyScale, loopBeats, spec, /busy|active|fast/.test(lower) ? 'active' : 'medium');
      await runTool('create_midi_clip', {
        trackId: tid,
        name: isArp ? 'Arpeggio Pattern' : 'Lead Melody',
        startBeat: session.loopStartBeat,
        lengthBeats: loopBeats,
        notes,
      });
      await runTool('add_fx_plugin', { trackId: tid, type: 'delay' });
      await runTool('update_track', { trackId: tid, volumeDb: -3.5, pan: 0.18 });
      notesLog.push(`Added **${isArp ? 'Synth Arp' : isBell ? 'Lo-Fi Bells' : 'Counter Melody'}** (${notes.length} notes in ${NOTE_NAMES[activeKeyRoot]} ${activeKeyScale}) with stereo Delay`);
    }
  }

  // Add pad / atmosphere
  if (/(add|layer|create).*(pad|string|swell|ambient|chords?)/.test(lower) && !/vinyl|riser/.test(lower)) {
    const isRhodes = /(rhodes|piano|keys|electric piano)/.test(lower);
    const trackRes = await runTool('create_track', {
      name: isRhodes ? 'Electric Keys' : 'Warm Pad',
      type: 'midi',
      instrumentPreset: isRhodes ? 'rhodes' : 'warm_pad',
      color: '#ec4899',
    });
    const tid = (trackRes.data as any)?.trackId;
    if (tid) {
      const notes = generateChordNotes(activeKeyRoot, activeKeyScale, loopBeats, {
        ...spec,
        style: isRhodes ? 'lofi_strum' : 'sustained',
      });
      await runTool('create_midi_clip', {
        trackId: tid,
        name: isRhodes ? 'Key Voicings' : 'Lush Pad Layer',
        startBeat: session.loopStartBeat,
        lengthBeats: loopBeats,
        notes,
      });
      await runTool('add_fx_plugin', { trackId: tid, type: 'reverb' });
      await runTool('update_track', { trackId: tid, volumeDb: -5.0 });
      notesLog.push(`Layered **${isRhodes ? 'Electric Keys' : 'Warm Pad'}** (${notes.length} chord notes) with Reverb`);
    }
  }

  // Add bassline
  if (/(add|write|create).*(bass|sub|808)/.test(lower)) {
    const preset = /(synth|acid|funk|house)/.test(lower) ? 'synth_bass' : 'sub_bass';
    const trackRes = await runTool('create_track', {
      name: preset === 'synth_bass' ? 'Analog Bass' : 'Deep Sub Bass',
      type: 'midi',
      instrumentPreset: preset,
      color: '#22d3ee',
    });
    const tid = (trackRes.data as any)?.trackId;
    if (tid) {
      const notes = generateBassline(activeKeyRoot, activeKeyScale, loopBeats, spec, sessionGenre);
      await runTool('create_midi_clip', {
        trackId: tid,
        name: 'Bassline',
        startBeat: session.loopStartBeat,
        lengthBeats: loopBeats,
        notes,
      });
      await runTool('update_track', { trackId: tid, volumeDb: -2.0 });
      notesLog.push(`Added **${preset === 'synth_bass' ? 'Analog Bass' : 'Deep Sub Bass'}** (${notes.length} notes locked to ${NOTE_NAMES[activeKeyRoot]} ${activeKeyScale})`);
    }
  }

  // Add drums
  if (/(add|write|create).*(drum|beat|groove|percussion)/.test(lower)) {
    const genre = detectGenre(prompt);
    const kit = genre === 'house' ? 'drum_kit_house' : genre === 'trap' ? 'drum_kit_808' : 'drum_kit_lofi';
    const trackRes = await runTool('create_track', {
      name: 'Studio Drums',
      type: 'drums',
      instrumentPreset: kit,
      color: '#f43f5e',
    });
    const tid = (trackRes.data as any)?.trackId;
    if (tid) {
      const notes = generateDrumGroove(genre, loopBeats, 0.32);
      await runTool('create_midi_clip', {
        trackId: tid,
        name: 'Drum Groove',
        startBeat: session.loopStartBeat,
        lengthBeats: loopBeats,
        notes,
      });
      notesLog.push(`Added **Studio Drums** (${notes.length} hits)`);
    }
  }

  // Add audio clip (riser / vinyl / ambient stem)
  if (/(add|generate|insert).*(riser|sweep|vinyl|crackle|audio|stem|texture)/.test(lower)) {
    const style = /riser|sweep|build/.test(lower)
      ? 'synth_riser'
      : /vinyl|crackle|dust/.test(lower)
        ? 'vinyl_texture'
        : 'ambient_stem';
    let audioTrack = session.tracks.find((t) => t.type === 'audio');
    let tid = audioTrack?.id;
    if (!tid) {
      const tr = await runTool('create_track', {
        name: style === 'synth_riser' ? 'FX Riser' : 'Audio Texture',
        type: 'audio',
        instrumentPreset: 'none',
        color: '#10b981',
      });
      tid = (tr.data as any)?.trackId;
    }
    if (tid) {
      const bars = style === 'synth_riser' ? 2 : 4;
      const startBeat = style === 'synth_riser' ? Math.max(0, loopBeats - bars * 4) : 0;
      const cRes = await runTool('create_audio_clip', { trackId: tid, generateStyle: style, startBeat, bars });
      const cid = (cRes.data as any)?.clipId;
      if (cid) {
        await runTool('edit_clip', { clipId: cid, fadeInBeats: 0.5, fadeOutBeats: 0.5, gainDb: -4.0 });
      }
      notesLog.push(`Generated **${style.replace('_', ' ')}** audio clip (${bars} bars) with smooth fades`);
    }
  }

  // Arrangement expansion / B-section / duplicate
  if (/(b[- ]?section|chorus|variation|extend|double|expand|arrange)/.test(lower)) {
    const maxEnd = Math.max(
      16,
      ...session.tracks.flatMap((t) => t.clips.map((c) => c.startBeat + c.lengthBeats))
    );
    await runTool('add_section_marker', { name: 'B Section / Chorus', beat: maxEnd, color: '#22d3ee' });
    for (const t of session.tracks) {
      const lastClip = t.clips[t.clips.length - 1];
      if (!lastClip) continue;
      const dup = await runTool('duplicate_clip', { clipId: lastClip.id, targetStartBeat: maxEnd });
      const newClipId = (dup.data as any)?.clipId;
      // Add subtle energy lift on the B section
      if (newClipId && t.type === 'midi' && /key|rhodes|lead|melody/.test(t.name.toLowerCase())) {
        await runTool('transform_midi_clip', { clipId: newClipId, action: 'humanize', timingBeats: 0.025, velocityRange: 10 });
      }
    }
    await runTool('set_session_settings', { loopEnabled: true, loopStartBeat: 0, loopEndBeat: maxEnd + 16 });
    notesLog.push(`Extended arrangement with a **B Section / Chorus** starting at bar ${Math.floor(maxEnd / 4) + 1}`);
  }

  // MIDI transforms: humanize / quantize / transpose
  const targets = findTargetTracks(session, lower);
  const effectiveTargets = targets.length > 0 ? targets : session.tracks.filter((t) => t.type !== 'audio');

  if (/humanize|swing|loosen|groove feel/.test(lower)) {
    for (const t of effectiveTargets) {
      for (const c of t.clips) {
        if (c.type === 'midi') {
          await runTool('transform_midi_clip', {
            clipId: c.id,
            action: 'humanize',
            timingBeats: 0.032,
            velocityRange: 14,
          });
        }
      }
    }
    notesLog.push(`Humanized timing & velocity on **${effectiveTargets.map((t) => t.name).join(', ')}**`);
  }

  if (/quantize|tighten|snap/.test(lower)) {
    const grid = /8th|eighth/.test(lower) ? 0.5 : 0.25;
    for (const t of effectiveTargets) {
      for (const c of t.clips) {
        if (c.type === 'midi') {
          await runTool('transform_midi_clip', { clipId: c.id, action: 'quantize', gridBeats: grid, strength: 0.9 });
        }
      }
    }
    notesLog.push(`Quantized **${effectiveTargets.map((t) => t.name).join(', ')}** to ${grid === 0.5 ? '1/8' : '1/16'} grid`);
  }

  if (/transpose|pitch\s*(up|down)|octave\s*(up|down)|semitone/.test(lower)) {
    const numMatch = lower.match(/([+-]?\d+)\s*(?:semitone|st|half)/);
    let st = numMatch ? Number(numMatch[1]) : /octave/.test(lower) ? 12 : 2;
    if (/down|lower|-/.test(lower) && st > 0) st = -st;
    const melodicTargets = effectiveTargets.filter((t) => t.type === 'midi');
    for (const t of melodicTargets) {
      for (const c of t.clips) {
        if (c.type === 'midi') {
          await runTool('transform_midi_clip', { clipId: c.id, action: 'transpose', semitones: st });
        }
      }
    }
    notesLog.push(`Transposed **${melodicTargets.map((t) => t.name).join(', ')}** by **${st > 0 ? '+' : ''}${st} semitones**`);
  }

  // Insert FX plugins
  const fxMatches: Array<[RegExp, string]> = [
    [/\breverb\b|space|hall|wet/, 'reverb'],
    [/\bdelay\b|echo/, 'delay'],
    [/\bchorus\b|wide|shimmer/, 'chorus'],
    [/\bcomp(ressor)?\b|punch|glue/, 'compressor'],
    [/\beq(ualiser|ualizer)?\b|bright|warmth/, 'equaliser'],
    [/\blowpass\b|filter|muffle|dark/, 'lowpass'],
    [/\bphaser\b|swirl/, 'phaser'],
  ];
  if (/(add|put|insert|apply|give|make).*(reverb|delay|echo|chorus|comp|eq|lowpass|filter|phaser|warm|punch|space)/.test(lower)) {
    const fxTargets = targets.length > 0 ? targets : session.tracks.slice(0, 2);
    for (const [rx, fxType] of fxMatches) {
      if (rx.test(lower)) {
        for (const t of fxTargets) {
          await runTool('add_fx_plugin', { trackId: t.id, type: fxType });
        }
        notesLog.push(`Inserted Tracktion **${fxType}** plugin on **${fxTargets.map((t) => t.name).join(', ')}**`);
      }
    }
  }

  // Mix / Volume / Pan / Mute / Solo
  if (/(louder|boost|turn up|quieter|softer|turn down|mute|unmute|solo|pan|balance|mix)/.test(lower)) {
    const mixTargets = targets.length > 0 ? targets : session.tracks;
    if (/balance|auto[- ]?mix|clean mix/.test(lower)) {
      for (const t of session.tracks) {
        const vol = t.type === 'drums' ? -1.5 : /bass/.test(t.name.toLowerCase()) ? -2.0 : t.type === 'audio' ? -8.5 : -3.5;
        const pan = /key|rhodes/.test(t.name.toLowerCase()) ? -0.18 : /lead|melody|bell/.test(t.name.toLowerCase()) ? 0.22 : 0;
        await runTool('update_track', { trackId: t.id, volumeDb: vol, pan });
      }
      notesLog.push('Balanced track levels & stereo panning across the mixer');
    } else {
      for (const t of mixTargets) {
        const patch: Record<string, any> = {};
        if (/louder|boost|turn up/.test(lower)) patch.volumeDb = Math.min(4, t.volumeDb + 3.0);
        if (/quieter|softer|turn down/.test(lower)) patch.volumeDb = Math.max(-36, t.volumeDb - 3.5);
        if (/\bunmute\b/.test(lower)) patch.mute = false;
        else if (/\bmute\b/.test(lower)) patch.mute = true;
        if (/\bunsolo\b/.test(lower)) patch.solo = false;
        else if (/\bsolo\b/.test(lower)) patch.solo = true;
        if (/pan.*left/.test(lower)) patch.pan = -0.35;
        if (/pan.*right/.test(lower)) patch.pan = 0.35;
        if (/pan.*center/.test(lower)) patch.pan = 0;
        if (Object.keys(patch).length > 0) {
          await runTool('update_track', { trackId: t.id, ...patch });
          notesLog.push(`Updated mixer strip for **${t.name}**`);
        }
      }
    }
  }

  // Fallback if prompt was very open-ended: add a tasteful musical counter-melody layer!
  if (toolCalls.length === 0) {
    const trackRes = await runTool('create_track', {
      name: 'Agent Idea (Bells)',
      type: 'midi',
      instrumentPreset: 'fm_bell',
      color: '#a855f7',
    });
    const tid = (trackRes.data as any)?.trackId;
    if (tid) {
      const notes = generateMelody(activeKeyRoot, activeKeyScale, loopBeats, spec, 'medium');
      await runTool('create_midi_clip', {
        trackId: tid,
        name: 'Musical Spark',
        startBeat: 0,
        lengthBeats: loopBeats,
        notes,
      });
      await runTool('add_fx_plugin', { trackId: tid, type: 'reverb' });
      notesLog.push(`Added an expressive **Agent Idea (Bells)** counter-melody (${notes.length} notes in ${NOTE_NAMES[activeKeyRoot]} ${activeKeyScale}) with Reverb`);
    }
  }

  const title = prompt.length > 52 ? prompt.slice(0, 49) + '...' : prompt;
  return {
    title,
    toolCalls,
    reply: `Done! Here's what I edited in your Tracktion Engine session:\n\n${notesLog.map((l) => `- ${l}`).join('\n')}\n\nAudition the change with **Play** or use **A / B** in Change Review to compare Before vs. After. You can **Keep** or **Revert** anytime.`,
  };
}
