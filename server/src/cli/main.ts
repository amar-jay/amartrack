#!/usr/bin/env node
import { Console } from 'node:console';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Amartrack } from './sdk.js';
import { callOperation, listOperations } from './operations.js';

const help = `Amartrack CLI

Usage: npm run --silent cli -- <command> [arguments] [options]

Commands
  health                               Check engine connectivity
  session | inspect                    Read the full session and review history
  tracks [--track ID] [beat range]     Read tracks and their clips
  clips [--track ID] [--clip ID] [beat range]
                                       Read clips and their complete note lists
  notes [--track ID] [--clip ID] [beat range]
                                       Read notes with sequence and timeline coordinates
  operations                           List callable mutations and argument signatures
  call OP [JSON_ARRAY|-]               Call a named mutation, optionally reading JSON from stdin
  run FILE.mjs [-- SCRIPT_ARGS...]      Run a JavaScript module with the scripting SDK
  cues [--all]                         List the musician's open cues (marks, notes, samples)
  cue-ack CUE_ID                       Mark a cue as seen (shown to the musician)
  cue-done CUE_ID [NOTE]               Resolve a cue with an optional note for the musician
  history                              List pending and reviewed transactions
  accept TRANSACTION_ID                Accept a transaction
  revert TRANSACTION_ID                Revert the current transaction revision
  saved                                List saved sessions on the engine
  save [ENGINE_FILE_PATH]              Save the current session
  load ENGINE_FILE_PATH                Load a saved session
  render OUTPUT.wav [--track ID] [beat range]
                                       Write the rendered WAV to a local file
  render OUTPUT.wav --transaction ID --version before|after
                                       Download a cached transaction audition

Options
  --start BEAT, --end BEAT              Absolute beat range with an exclusive end
  --server-url URL                      Override AMARTRACK_SERVER_URL for cues (default http://127.0.0.1:48090)
  --engine-url URL                      Override AMARTRACK_ENGINE_URL (default http://127.0.0.1:48080)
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

async function cueRequest(base: string, route: string, patch?: Record<string, unknown>) {
  const res = await fetch(`${base}${route}`, patch
    ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }
    : undefined);
  const data = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !data || data.ok === false) throw new Error(data?.error || `Cue request failed (${res.status})`);
  return data;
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
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (!command || command === 'help' || values.help) {
    process.stdout.write(help);
    return;
  }
  const studio = new Amartrack(values['engine-url']);
  const serverUrl = (values['server-url'] || process.env.AMARTRACK_SERVER_URL || 'http://127.0.0.1:48090').replace(/\/$/, '');
  const range = { startBeat: beat(values.start), endBeat: beat(values.end) };
  const selection = { ...range, trackId: values.track, clipId: values.clip };
  function check(min: number, max = min, options: string[] = []) {
    if (args.length < min || args.length > max || args.some(arg => !arg.trim())) {
      throw new Error(`Invalid arguments for ${command}. Use --help for usage.`);
    }
    for (const key of ['start', 'end', 'track', 'clip', 'transaction', 'version'] as const) {
      if (values[key] !== undefined && !options.includes(key)) throw new Error(`--${key} is unavailable for ${command}`);
      if (values[key] !== undefined && !values[key].trim()) throw new Error(`--${key} requires a value`);
    }
    if (scriptArgs.length && command !== 'run') throw new Error('Arguments after -- are only available to run');
  }

  let result: unknown;
  switch (command) {
    case 'health': check(0); result = await studio.health(); break;
    case 'inspect':
    case 'session': check(0); result = await studio.getSession(); break;
    case 'tracks': check(0, 0, ['start', 'end', 'track']); result = await studio.inspectTracks({ ...range, trackId: values.track }); break;
    case 'clips': check(0, 0, ['start', 'end', 'track', 'clip']); result = await studio.inspectClips(selection); break;
    case 'notes': check(0, 0, ['start', 'end', 'track', 'clip']); result = await studio.inspectNotes(selection); break;
    case 'operations': check(0); result = { operations: listOperations() }; break;
    case 'call': check(1, 2); result = await callOperation(studio, args[0], await readJsonArgument(args[1])); break;
    case 'run': check(1); result = await runScript(studio, args[0], scriptArgs); break;
    case 'cues': check(0); result = await cueRequest(serverUrl, `/api/cues${values.all ? '?all=1' : ''}`); break;
    case 'cue-ack': check(1); result = await cueRequest(serverUrl, `/api/cues/${encodeURIComponent(args[0])}`, { status: 'seen' }); break;
    case 'cue-done': check(1, 2); result = await cueRequest(serverUrl, `/api/cues/${encodeURIComponent(args[0])}`, { status: 'done', ...(args[1] ? { agentNote: args[1] } : {}) }); break;
    case 'history': check(0); result = await studio.getHistory(); break;
    case 'accept': check(1); result = await studio.acceptTransaction(args[0]); break;
    case 'revert': check(1); result = await studio.revertTransaction(args[0]); break;
    case 'saved': check(0); result = await studio.listSavedSessions(); break;
    case 'save': check(0, 1); result = await studio.saveSession(args[0]); break;
    case 'load': check(1); result = await studio.loadSession(args[0]); break;
    case 'render': {
      if (values.transaction !== undefined || values.version !== undefined) {
        check(1, 1, ['transaction', 'version']);
        const { transaction, version } = values;
        if (!transaction || (version !== 'before' && version !== 'after')) {
          throw new Error('Transaction audio requires --transaction ID and --version before|after');
        }
        result = await studio.renderTransactionWav(args[0], transaction, version);
      } else {
        check(1, 1, ['start', 'end', 'track']);
        result = await studio.renderWav(args[0], { ...range, trackId: values.track });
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
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
