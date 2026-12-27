import { EngineClient } from '../engineClient.js';
import { NOTE_NAMES } from './musicTheory.js';
import { SessionState } from '../types.js';

export interface StudioToolDef {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const STUDIO_TOOLS: StudioToolDef[] = [
  {
    name: 'get_session_summary',
    description:
      'Inspect the current Tracktion Engine studio session: tempo, key, loop range, tracks, clips, MIDI note counts, plugins, and markers.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'set_session_settings',
    description: 'Update session tempo (BPM), time signature, musical key/scale, or loop range.',
    parameters: {
      type: 'object',
      properties: {
        tempo: { type: 'number', description: 'Tempo in BPM (40-240)' },
        timeSigNumerator: { type: 'number', description: 'Beats per bar (e.g. 4, 3, 6)' },
        timeSigDenominator: { type: 'number', description: 'Beat unit (4 or 8)' },
        keyRoot: { type: 'number', description: 'Key root 0=C, 1=C#, 2=D, ..., 11=B' },
        keyScale: {
          type: 'string',
          description: 'Scale name: major, minor, dorian, mixolydian, harmonic_minor, pentatonic_minor',
        },
        loopEnabled: { type: 'boolean' },
        loopStartBeat: { type: 'number' },
        loopEndBeat: { type: 'number' },
      },
    },
  },
  {
    name: 'create_track',
    description:
      'Add a new MIDI, Drum, or Audio track powered by Tracktion Engine (FourOsc synth, Drum Sampler, or Audio channel).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: ['midi', 'drums', 'audio'] },
        instrumentPreset: {
          type: 'string',
          description:
            'Preset: rhodes, warm_pad, sub_bass, synth_bass, pluck_lead, fm_bell, acid_lead, piano_keys, drum_kit_lofi, drum_kit_808, drum_kit_house, none',
        },
        color: { type: 'string', description: 'Hex color e.g. #f59e0b' },
      },
      required: ['name', 'type'],
    },
  },
  {
    name: 'update_track',
    description: 'Adjust track mix/settings: volumeDb (-60..+6), pan (-1..+1), mute, solo, rename, or instrumentPreset.',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        name: { type: 'string' },
        volumeDb: { type: 'number' },
        pan: { type: 'number' },
        mute: { type: 'boolean' },
        solo: { type: 'boolean' },
        instrumentPreset: { type: 'string' },
      },
      required: ['trackId'],
    },
  },
  {
    name: 'delete_track',
    description: 'Delete a track from the session.',
    parameters: {
      type: 'object',
      properties: { trackId: { type: 'string' } },
      required: ['trackId'],
    },
  },
  {
    name: 'create_midi_clip',
    description:
      'Create a MIDI clip on a track with notes. Note startBeat is relative to clip start. For drums use GM pitches (36=kick, 37=rim, 38=snare, 39=clap, 42=closedHat, 46=openHat, 49=crash).',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        name: { type: 'string' },
        startBeat: { type: 'number' },
        lengthBeats: { type: 'number' },
        notes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pitch: { type: 'number' },
              startBeat: { type: 'number' },
              lengthBeats: { type: 'number' },
              velocity: { type: 'number' },
            },
            required: ['pitch', 'startBeat', 'lengthBeats', 'velocity'],
          },
        },
      },
      required: ['trackId', 'name', 'startBeat', 'lengthBeats'],
    },
  },
  {
    name: 'create_audio_clip',
    description: 'Generate and insert a real WAV audio clip onto an audio track (vinyl_texture, synth_riser, ambient_stem).',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        generateStyle: { type: 'string', enum: ['vinyl_texture', 'synth_riser', 'ambient_stem'] },
        startBeat: { type: 'number' },
        bars: { type: 'number' },
      },
      required: ['trackId', 'generateStyle', 'startBeat', 'bars'],
    },
  },
  {
    name: 'edit_clip',
    description: 'Move, resize, rename, mute, or edit audio properties (gainDb, fadeInBeats, fadeOutBeats, pitchSemitones, speedRatio) of any clip.',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        name: { type: 'string' },
        startBeat: { type: 'number' },
        lengthBeats: { type: 'number' },
        muted: { type: 'boolean' },
        gainDb: { type: 'number' },
        fadeInBeats: { type: 'number' },
        fadeOutBeats: { type: 'number' },
        pitchSemitones: { type: 'number' },
        speedRatio: { type: 'number' },
      },
      required: ['clipId'],
    },
  },
  {
    name: 'split_clip',
    description: 'Split an audio or MIDI clip cleanly at splitBeat (session beat position).',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        splitBeat: { type: 'number' },
      },
      required: ['clipId', 'splitBeat'],
    },
  },
  {
    name: 'duplicate_clip',
    description: 'Duplicate an existing clip onto the same track at targetStartBeat (or right after it if omitted).',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        targetStartBeat: { type: 'number' },
      },
      required: ['clipId'],
    },
  },
  {
    name: 'replace_clip_notes',
    description: 'Replace all MIDI notes inside an existing MIDI clip.',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        notes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pitch: { type: 'number' },
              startBeat: { type: 'number' },
              lengthBeats: { type: 'number' },
              velocity: { type: 'number' },
            },
            required: ['pitch', 'startBeat', 'lengthBeats', 'velocity'],
          },
        },
      },
      required: ['clipId', 'notes'],
    },
  },
  {
    name: 'transform_midi_clip',
    description: 'Apply a musical transform to a MIDI clip: quantize, humanize, or transpose.',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        action: { type: 'string', enum: ['quantize', 'humanize', 'transpose'] },
        gridBeats: { type: 'number', description: 'For quantize (e.g. 0.25 = 16th note, 0.5 = 8th note)' },
        strength: { type: 'number', description: 'For quantize (0..1)' },
        timingBeats: { type: 'number', description: 'For humanize (e.g. 0.03)' },
        velocityRange: { type: 'number', description: 'For humanize (e.g. 12)' },
        semitones: { type: 'number', description: 'For transpose (e.g. +2, -5, +12)' },
      },
      required: ['clipId', 'action'],
    },
  },
  {
    name: 'add_fx_plugin',
    description: 'Insert a Tracktion Engine audio effect plugin onto a track.',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        type: {
          type: 'string',
          enum: ['equaliser', 'compressor', 'reverb', 'delay', 'chorus', 'lowpass', 'phaser'],
        },
      },
      required: ['trackId', 'type'],
    },
  },
  {
    name: 'add_section_marker',
    description: 'Add an arrangement marker (e.g. Intro, Verse, Chorus, Drop, Outro) at a beat position.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        beat: { type: 'number' },
        color: { type: 'string' },
      },
      required: ['name', 'beat'],
    },
  },
];

export function summarizeSessionForAgent(session: SessionState): Record<string, unknown> {
  return {
    name: session.name,
    tempo: session.tempo,
    timeSignature: `${session.timeSigNumerator}/${session.timeSigDenominator}`,
    key: `${NOTE_NAMES[session.keyRoot % 12]} ${session.keyScale}`,
    keyRoot: session.keyRoot,
    keyScale: session.keyScale,
    lengthBeats: session.lengthBeats,
    loop: {
      enabled: session.loopEnabled,
      startBeat: session.loopStartBeat,
      endBeat: session.loopEndBeat,
    },
    markers: session.markers,
    tracks: session.tracks.map((t) => ({
      id: t.id,
      name: t.name,
      type: t.type,
      instrumentPreset: t.instrumentPreset,
      volumeDb: t.volumeDb,
      pan: t.pan,
      mute: t.mute,
      solo: t.solo,
      plugins: t.plugins.map((p) => ({ id: p.id, type: p.type, name: p.name, enabled: p.enabled })),
      clips: t.clips.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        startBeat: c.startBeat,
        lengthBeats: c.lengthBeats,
        noteCount: c.notes?.length ?? 0,
        gainDb: c.gainDb,
        fadeInBeats: c.fadeInBeats,
        fadeOutBeats: c.fadeOutBeats,
      })),
    })),
  };
}

export async function executeStudioTool(
  engine: EngineClient,
  toolName: string,
  args: Record<string, any>
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  try {
    switch (toolName) {
      case 'get_session_summary': {
        const res = await engine.getSession();
        return { ok: true, summary: `Read session (${res.session.tracks.length} tracks @ ${res.session.tempo} BPM)`, data: summarizeSessionForAgent(res.session) };
      }
      case 'set_session_settings': {
        const res = await engine.updateSession({ ...args, actor: 'agent' });
        return { ok: true, summary: `Updated session settings (tempo=${res.session.tempo} BPM)`, data: summarizeSessionForAgent(res.session) };
      }
      case 'create_track': {
        const res = await engine.addTrack({
          name: String(args.name || 'New Track'),
          type: String(args.type || 'midi'),
          instrumentPreset: args.instrumentPreset ? String(args.instrumentPreset) : undefined,
          color: args.color ? String(args.color) : undefined,
          actor: 'agent',
        });
        return {
          ok: true,
          summary: `Created ${res.track.type} track "${res.track.name}" (${res.track.instrumentPreset})`,
          data: { trackId: res.track.id, name: res.track.name, instrumentPreset: res.track.instrumentPreset },
        };
      }
      case 'update_track': {
        const { trackId, ...rest } = args;
        await engine.updateTrack(String(trackId), { ...rest, actor: 'agent' });
        return { ok: true, summary: `Updated track ${trackId}` };
      }
      case 'delete_track': {
        await engine.deleteTrack(String(args.trackId), 'agent');
        return { ok: true, summary: `Deleted track ${args.trackId}` };
      }
      case 'create_midi_clip': {
        const notes = Array.isArray(args.notes) ? args.notes : [];
        const res = await engine.addMidiClip(String(args.trackId), {
          name: String(args.name || 'MIDI Clip'),
          startBeat: Number(args.startBeat ?? 0),
          lengthBeats: Number(args.lengthBeats ?? 8),
          notes,
          actor: 'agent',
        });
        return {
          ok: true,
          summary: `Added MIDI clip "${res.clip.name}" (${notes.length} notes, ${res.clip.lengthBeats} beats)`,
          data: { clipId: res.clip.id, name: res.clip.name, noteCount: notes.length },
        };
      }
      case 'create_audio_clip': {
        const res = await engine.addAudioClip(String(args.trackId), {
          generateStyle: String(args.generateStyle || 'vinyl_texture'),
          startBeat: Number(args.startBeat ?? 0),
          bars: Number(args.bars ?? 4),
          actor: 'agent',
        });
        return {
          ok: true,
          summary: `Generated audio clip "${res.clip.name}" (${args.bars ?? 4} bars)`,
          data: { clipId: res.clip.id, name: res.clip.name },
        };
      }
      case 'edit_clip': {
        const { clipId, ...rest } = args;
        const res = await engine.updateClip(String(clipId), { ...rest, actor: 'agent' });
        return { ok: true, summary: `Updated clip "${res.clip?.name || clipId}"` };
      }
      case 'split_clip': {
        const res = await engine.splitClip(String(args.clipId), Number(args.splitBeat), 'agent');
        return { ok: true, summary: `Split clip ${args.clipId} at beat ${args.splitBeat}`, data: { rightClipId: res.rightClip?.id } };
      }
      case 'duplicate_clip': {
        const res = await engine.duplicateClip(
          String(args.clipId),
          args.targetStartBeat !== undefined ? Number(args.targetStartBeat) : -1,
          'agent'
        );
        return { ok: true, summary: `Duplicated clip to beat ${res.clip?.startBeat}`, data: { clipId: res.clip?.id } };
      }
      case 'replace_clip_notes': {
        const notes = Array.isArray(args.notes) ? args.notes : [];
        await engine.replaceClipNotes(String(args.clipId), notes, 'agent');
        return { ok: true, summary: `Rewrote ${notes.length} notes in clip ${args.clipId}` };
      }
      case 'transform_midi_clip': {
        const cid = String(args.clipId);
        if (args.action === 'quantize') {
          await engine.quantizeClip(cid, Number(args.gridBeats ?? 0.25), Number(args.strength ?? 1.0), 'agent');
          return { ok: true, summary: `Quantized clip ${cid} to ${args.gridBeats ?? 0.25} beat grid` };
        }
        if (args.action === 'humanize') {
          await engine.humanizeClip(cid, Number(args.timingBeats ?? 0.03), Number(args.velocityRange ?? 12), 'agent');
          return { ok: true, summary: `Humanized clip ${cid} timing & velocity` };
        }
        if (args.action === 'transpose') {
          const st = Number(args.semitones ?? 0);
          await engine.transposeClip(cid, st, 'agent');
          return { ok: true, summary: `Transposed clip ${cid} by ${st >= 0 ? '+' : ''}${st} semitones` };
        }
        return { ok: false, summary: `Unknown transform action: ${args.action}` };
      }
      case 'add_fx_plugin': {
        const res = await engine.addPlugin(String(args.trackId), String(args.type), 'agent');
        return { ok: true, summary: `Inserted ${res.plugin?.name || args.type} plugin on track ${args.trackId}` };
      }
      case 'add_section_marker': {
        await engine.addMarker(String(args.name), Number(args.beat ?? 0), String(args.color || '#f59e0b'), 'agent');
        return { ok: true, summary: `Added marker "${args.name}" at beat ${args.beat}` };
      }
      default:
        return { ok: false, summary: `Unknown tool: ${toolName}` };
    }
  } catch (err: any) {
    return { ok: false, summary: `Error in ${toolName}: ${err?.message || String(err)}` };
  }
}
