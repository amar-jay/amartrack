#!/usr/bin/env node
import { Console } from 'node:console';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Amartrack } from './sdk.js';
import { callOperation, listOperations } from './operations.js';
import { CueClient, cueBrief } from './cues.js';

const help = `Amartrack CLI

Usage: npm run --silent cli -- <command> [arguments] [options]

Commands
  health                               Check engine connectivity (includes session status)
  status                               Revision, unsaved changes, and the active transaction lock
  session | inspect                    Read the full session and review history
  tracks [--track ID] [beat range]     Read tracks and their clips
  clips [--track ID] [--clip ID] [beat range]
                                       Read clips and their complete note lists
  notes [--track ID] [--clip ID] [beat range]
                                       Read notes with sequence and timeline coordinates
  operations [--schema]                List callable mutations; --schema adds each object's fields from the engine
  call OP [JSON_ARRAY|-] [--expect-revision N] [--dry-run] [--compact] [--force]
                                       Call a named mutation, optionally reading JSON from stdin.
                                       --dry-run validates and simulates without changing the session
                                       --compact returns {ok, revision, …} instead of the full session
  automation TRACK_ID                  Automation lanes and every automatable target on a track
  pitch (--clip ID | --track ID) [beat range]
                                       Pitch read-out (notes, cents, key) and sibilance events
  collect [ENGINE_DIR] [--zip]         Bundle the session and its media into a portable directory
  run FILE.mjs [-- SCRIPT_ARGS...]      Run a JavaScript module with the scripting SDK
  cues [--all]                         List the musician's open cues (marks, notes, samples)
  cue CUE_ID [--listen DIR]            One cue with its context: bars, seconds, track, clips, sample clip.
                                       --listen also renders the passage (mix and cue tracks) with stats
  cue-next [--wait SECONDS] [--ack] [--listen DIR]
                                       The oldest open cue with context; --wait blocks until one arrives
  cue-ack CUE_ID                       Mark a cue as seen (shown to the musician)
  cue-done CUE_ID [NOTE] [--transaction ID]
                                       Resolve a cue, with a note and the transaction that answers it
  history                              List pending and reviewed transactions
  accept TRANSACTION_ID                Accept a transaction
  revert TRANSACTION_ID [--dry-run]    Undo one transaction's changes, keeping later work; refused with
                                       revert_conflict if those changes were edited since. --dry-run previews
  saved                                List saved sessions on the engine
  save [ENGINE_FILE_PATH]              Save the current session
  load ENGINE_FILE_PATH [--force]      Load a saved session (refused if the open one is unsaved)
  render OUTPUT.wav [--track ID[,ID...]] [beat range] [--window SECONDS]
                                       Write the rendered WAV to a local file and report audio stats
  stems DIRECTORY [--track ID[,ID...]] [beat range]
                                       Render each track to its own WAV, with audio stats
  render OUTPUT.wav --transaction ID --version before|after [--scope song|passage]
                                       Download a transaction audition (song from beat 0, or the changed passage)

Options
  --start BEAT, --end BEAT              Absolute beat range with an exclusive end
  --server-url URL                      Override AMARTRACK_SERVER_URL for cues (default http://127.0.0.1:48090)
  --engine-url URL                      Override AMARTRACK_ENGINE_URL (default http://127.0.0.1:48080)
  --force                              Replace a session that has unsaved changes (a recovery copy is kept)
  --expect-revision N                  Reject the write unless the session is still at revision N
  --help, -h                           Show help

Commands return JSON on stdout. Errors go to stderr with a nonzero exit status.
`;

function beat(value: string | undefined) {
  if (value === undefined) return undefined;
  return value.trim() === '' ? NaN : Number(value);
}

async function readJsonArgument(value: string | undefined): Promise<unknown> {
  if (value === undefined) return [];
  let json = value;
  if (value === '-') {
    process.stdin.setEncoding('utf8');
    json = '';
    for await (const chunk of process.stdin) json += chunk;
  }
  try {
    return JSON.parse(json);
  } catch {
    throw new Error('Mutation arguments must be a valid JSON array');
  }
}

async function runScript(studio: Amartrack, filePath: string, args: string[]) {
  if (!filePath.endsWith('.mjs')) throw new Error('A .mjs script is required');
  const previousConsole = globalThis.console;
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
  try {
    const module = await import(pathToFileURL(resolve(filePath)).href);
    if (typeof module.default !== 'function') throw new Error('Script must default-export a function (studio, args)');
    return await module.default(studio, args);
  } finally {
    globalThis.console = previousConsole;
  }
}

async function execute(argv: string[]) {
  const scriptArgIndex = argv.indexOf('--');
  const cliArgs = scriptArgIndex < 0 ? argv : argv.slice(0, scriptArgIndex);
  const scriptArgs = scriptArgIndex < 0 ? [] : argv.slice(scriptArgIndex + 1);
  const { values, positionals: [command, ...args] } = parseArgs({
    args: cliArgs,
    allowPositionals: true,
    options: {
      'engine-url': { type: 'string' },
      'server-url': { type: 'string' },
      all: { type: 'boolean' },
      start: { type: 'string' },
      end: { type: 'string' },
      track: { type: 'string' },
      clip: { type: 'string' },
      transaction: { type: 'string' },
      version: { type: 'string' },
      window: { type: 'string' },
      force: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      compact: { type: 'boolean' },
      zip: { type: 'boolean' },
      scope: { type: 'string' },
      schema: { type: 'boolean' },
      ack: { type: 'boolean' },
      wait: { type: 'string' },
      listen: { type: 'string' },
      'expect-revision': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (!command || command === 'help' || values.help) {
    process.stdout.write(help);
    return;
  }
  const studio = new Amartrack(values['engine-url'], values['server-url']);
  const cues = studio.cues;
  const range = { startBeat: beat(values.start), endBeat: beat(values.end) };
  const selection = { ...range, trackId: values.track, clipId: values.clip };
  function check(min: number, max = min, options: string[] = []) {
    if (args.length < min || args.length > max || args.some(arg => !arg.trim())) {
      throw new Error(`Invalid arguments for ${command}. Use --help for usage.`);
    }
    for (const key of ['start', 'end', 'track', 'clip', 'transaction', 'version', 'window', 'expect-revision', 'wait', 'listen', 'scope'] as const) {
      if (values[key] !== undefined && !options.includes(key)) throw new Error(`--${key} is unavailable for ${command}`);
      if (values[key] !== undefined && !values[key].trim()) throw new Error(`--${key} requires a value`);
    }
    if (scriptArgs.length && command !== 'run') throw new Error('Arguments after -- are only available to run');
    for (const flag of ['force', 'dry-run', 'schema', 'ack', 'all', 'compact', 'zip'] as const) {
      if (values[flag] && !options.includes(flag)) throw new Error(`--${flag} is unavailable for ${command}`);
    }
  }
  const trackList = values.track?.split(',').map(id => id.trim()).filter(Boolean);
  const windowSeconds = values.window === undefined ? undefined : Number(values.window);
  if (windowSeconds !== undefined && !(windowSeconds > 0)) throw new Error('--window must be a positive number of seconds');
  if (values['expect-revision'] !== undefined) {
    const expected = Number(values['expect-revision']);
    if (!Number.isInteger(expected)) throw new Error('--expect-revision must be an integer');
    studio.expectedRevision = expected;
  }

  let result: unknown;
  switch (command) {
    case 'health': check(0); result = await studio.health(); break;
    case 'status': check(0); result = { ok: true, status: await studio.status() }; break;
    case 'inspect':
    case 'session': check(0); result = await studio.getSession(); break;
    case 'tracks': check(0, 0, ['start', 'end', 'track']); result = await studio.inspectTracks({ ...range, trackId: values.track }); break;
    case 'clips': check(0, 0, ['start', 'end', 'track', 'clip']); result = await studio.inspectClips(selection); break;
    case 'notes': check(0, 0, ['start', 'end', 'track', 'clip']); result = await studio.inspectNotes(selection); break;
    case 'operations': {
      check(0, 0, ['schema']);
      if (values.schema) {
        const { schemas } = await studio.schemas();
        result = { operations: listOperations(schemas), note: schemas.note, meta: schemas.meta };
      } else {
        result = { operations: listOperations() };
      }
      break;
    }
    case 'call':
      check(1, 2, ['expect-revision', 'force', 'dry-run', 'compact']);
      studio.dryRun = !!values['dry-run'];
      studio.compact = !!values.compact;
      result = await callOperation(studio, args[0], await readJsonArgument(args[1]), { force: values.force });
      break;
    case 'run': check(1); result = await runScript(studio, args[0], scriptArgs); break;
    case 'cues': check(0, 0, ['all']); result = await cues.list(values.all); break;
    case 'cue': {
      check(1, 1, ['listen']);
      const { cue } = await cues.get(args[0]);
      result = { ok: true, ...await cueBrief(studio, cue, values.listen) };
      break;
    }
    case 'cue-next': {
      check(0, 0, ['wait', 'ack', 'listen']);
      const wait = values.wait === undefined ? 0 : Number(values.wait);
      if (!(wait >= 0 && wait <= 300)) throw new Error('--wait must be between 0 and 300 seconds');
      let { cue } = await cues.next(wait);
      if (cue && values.ack) cue = (await cues.update(cue.id, { status: 'seen' })).cue;
      result = cue ? { ok: true, ...await cueBrief(studio, cue, values.listen) } : { ok: true, cue: null };
      break;
    }
    case 'cue-ack': check(1); result = await cues.update(args[0], { status: 'seen' }); break;
    case 'cue-done':
      check(1, 2, ['transaction']);
      result = await cues.update(args[0], {
        status: 'done', ...(args[1] ? { agentNote: args[1] } : {}), ...(values.transaction ? { transactionId: values.transaction } : {}),
      });
      break;
    case 'history': check(0); result = await studio.getHistory(); break;
    case 'automation': check(1); result = await studio.getAutomation(args[0]); break;
    case 'pitch': check(0, 0, ['clip', 'track', 'start', 'end']); result = await studio.analyzePitch(selection); break;
    case 'collect': check(0, 1, ['zip']); result = await studio.collectProject({ ...(args[0] ? { directory: args[0] } : {}), zip: !!values.zip }); break;
    case 'accept': check(1); result = await studio.acceptTransaction(args[0]); break;
    case 'revert': check(1, 1, ['dry-run']); studio.dryRun = !!values['dry-run']; result = await studio.revertTransaction(args[0]); break;
    case 'saved': check(0); result = await studio.listSavedSessions(); break;
    case 'save': check(0, 1); result = await studio.saveSession(args[0]); break;
    case 'load': check(1, 1, ['force']); result = await studio.loadSession(args[0], { force: values.force }); break;
    case 'stems': check(1, 1, ['start', 'end', 'track', 'window']); result = await studio.renderStems(args[0], { ...range, trackIds: trackList, windowSeconds }); break;
    case 'render': {
      if (values.transaction !== undefined || values.version !== undefined) {
        check(1, 1, ['transaction', 'version', 'scope']);
        const { transaction, version, scope = 'song' } = values;
        if (!transaction || (version !== 'before' && version !== 'after')) {
          throw new Error('Transaction audio requires --transaction ID and --version before|after');
        }
        if (scope !== 'song' && scope !== 'passage') throw new Error('--scope must be song or passage');
        result = await studio.renderTransactionWav(args[0], transaction, version, scope);
      } else {
        check(1, 1, ['start', 'end', 'track', 'window']);
        result = await studio.renderWav(args[0], { ...range, trackIds: trackList, windowSeconds });
      }
      break;
    }
    default: throw new Error(`Unknown command: ${command}. Use --help for usage.`);
  }
  process.stdout.write(`${JSON.stringify(result ?? null)}\n`);
}

try {
  await execute(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const { code, details } = (error ?? {}) as { code?: string; details?: Record<string, unknown> };
  process.stderr.write(`${JSON.stringify({ ok: false, error: message, ...(code ? { code } : {}), ...(details ?? {}) })}\n`);
  process.exitCode = 1;
}
