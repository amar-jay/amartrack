import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Amartrack } from '../src/cli/sdk.js';
import { analyzeWav } from '../src/cli/audio.js';

/** 16-bit stereo PCM WAV: `silence` seconds of zeros, then `tone` seconds of a 0.5-amplitude sine. */
function pcmWav(silence: number, tone: number, sampleRate = 8000) {
  const frames = Math.round((silence + tone) * sampleRate);
  const data = Buffer.alloc(frames * 4);
  for (let frame = Math.round(silence * sampleRate); frame < frames; frame++) {
    const value = Math.round(0.5 * Math.sin(2 * Math.PI * 440 * frame / sampleRate) * 32767);
    data.writeInt16LE(value, frame * 4);
    data.writeInt16LE(value, frame * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 4, 28); header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function mockEngine(t: TestContext, handler: (request: IncomingMessage, response: ServerResponse) => unknown) {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}

async function temporaryDirectory(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'amartrack-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function sendJson(response: ServerResponse, value: unknown) {
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(value));
}

function cli(url: string, ...args: string[]) {
  const entry = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));
  return new Promise<{ code: number | string | undefined; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, ['--import', 'tsx', entry, '--engine-url', url, ...args], (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
}

const sequence = {
  revision: 13,
  tracks: [{
    id: 'track-1',
    clips: [{
      id: 'clip-1', trackId: 'track-1', startBeat: 8, lengthBeats: 4, contentOffsetBeats: 2,
      notes: [
        { id: 'hidden', startBeat: 0, lengthBeats: 1, pitch: 60, velocity: 90 },
        { id: 'early', startBeat: 2, lengthBeats: 0.5, pitch: 62, velocity: 100 },
        { id: 'overlap', startBeat: 2.5, lengthBeats: 1, pitch: 64, velocity: 100 },
        { id: 'right', startBeat: 4, lengthBeats: 1, pitch: 66, velocity: 100 },
      ],
    }],
  }, { id: 'track-2', clips: [] }],
};

test('CLI inspects complete MIDI and applies half-open timeline note filtering', async t => {
  const url = await mockEngine(t, (_request, response) => sendJson(response, { ok: true, session: sequence, history: [] }));
  const full = await cli(url, 'inspect');
  assert.equal(full.code, 0);
  assert.deepEqual(JSON.parse(full.stdout).session, sequence);
  const range = await cli(url, 'notes', '--track', 'track-1', '--start', '9', '--end', '10');
  assert.equal(range.code, 0);
  assert.deepEqual(JSON.parse(range.stdout), {
    revision: 13,
    notes: [{ ...sequence.tracks[0].clips[0].notes[2], trackId: 'track-1', clipId: 'clip-1', clipStartBeat: 0.5, timelineStartBeat: 8.5, timelineEndBeat: 9.5 }],
  });
  const complete = await new Amartrack(url).inspectNotes({ clipId: 'clip-1' });
  assert.equal(complete.notes.length, 4);
  assert.equal(complete.notes[0].timelineStartBeat, 6);
});

test('CLI lists supported mutations and rejects unknown operations before sending any request', async () => {
  const url = 'http://127.0.0.1:1';
  const operations = await cli(url, 'operations');
  assert.equal(operations.code, 0);
  assert.ok(JSON.parse(operations.stdout).operations.some(({ name }: { name: string }) => name === 'updateNote'));
  const unknown = await cli(url, 'call', 'constructor', '[]');
  assert.equal(unknown.code, 1);
  assert.equal(unknown.stdout, '');
  assert.match(JSON.parse(unknown.stderr).error, /Unknown operation: constructor/);
});

test('CLI executes a JavaScript module and aborts on an HTTP 200 application error', async t => {
  const calls: string[] = [];
  const url = await mockEngine(t, (request, response) => {
    calls.push(request.url ?? '');
    if (request.url === '/api/clips/clip-1/notes/n1') {
      sendJson(response, { ok: false, error: 'Note is missing' });
    } else {
      sendJson(response, { ok: true });
    }
  });
  const path = join(await temporaryDirectory(t), 'agent script.mjs');
  await writeFile(path, `
    export default (studio, [noteId]) => studio.transaction({ title: 'Adjust note' }, async tx => {
      console.log('editing', noteId);
      await tx.updateNote('clip-1', noteId, { velocity: 75 });
    });
  `);
  const failed = await cli(url, 'run', path, '--', 'n1');
  assert.equal(failed.code, 1);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /editing n1/);
  assert.match(failed.stderr, /Note is missing/);
  assert.deepEqual(calls, ['/api/transactions/begin', '/api/clips/clip-1/notes/n1', '/api/transactions/abort']);

  calls.length = 0;
  const succeeded = await cli(url, 'run', path, '--', 'n2');
  assert.equal(succeeded.code, 0);
  assert.deepEqual(JSON.parse(succeeded.stdout), { ok: true });
  assert.deepEqual(calls, ['/api/transactions/begin', '/api/clips/clip-1/notes/n2', '/api/transactions/commit']);
});

test('SDK leaves someone else’s transaction active if begin fails', async t => {
  const calls: string[] = [];
  const url = await mockEngine(t, (request, response) => {
    calls.push(request.url ?? '');
    sendJson(response, { ok: false, error: 'A transaction is already active' });
  });
  const studio = new Amartrack(url);
  await assert.rejects(studio.transaction({ title: 'Edit' }, () => assert.fail('callback ran')), /already active/);
  assert.deepEqual(calls, ['/api/transactions/begin']);
});

test('SDK reports both the commit and abort errors', async t => {
  const url = await mockEngine(t, (request, response) => {
    if (request.url === '/api/transactions/begin') sendJson(response, { ok: true });
    else sendJson(response, { ok: false, error: request.url?.endsWith('abort') ? 'Abort failed' : 'Commit failed' });
  });
  const studio = new Amartrack(url);
  await assert.rejects(studio.transaction({ title: 'Edit' }, () => 'completed edits'), /Commit failed.*Abort failed/);
});

test('CLI sends the requested rendering range and writes a WAV to the local path', async t => {
  const wav = pcmWav(0.5, 1);
  let requested: URL | undefined;
  const url = await mockEngine(t, (request, response) => {
    requested = new URL(request.url ?? '', 'http://localhost');
    response.setHeader('Content-Type', 'audio/wav');
    response.end(wav);
  });
  const file = join(await temporaryDirectory(t), 'range.wav');
  const result = await cli(url, 'render', file, '--start', '8', '--end', '12.5', '--track', 'track-1,track-2');
  assert.equal(result.code, 0);
  const rendered = JSON.parse(result.stdout);
  assert.equal(rendered.filePath, file);
  assert.equal(rendered.sizeBytes, wav.length);
  assert.equal(rendered.stats.silent, false);
  assert.equal(requested?.pathname, '/api/audio/mix');
  assert.equal(requested?.searchParams.get('startBeat'), '8');
  assert.equal(requested?.searchParams.get('endBeat'), '12.5');
  assert.deepEqual(requested?.searchParams.getAll('trackId'), ['track-1', 'track-2']);
  assert.deepEqual(await readFile(file), wav);

  const audition = await cli(url, 'render', file, '--transaction', 'tx1', '--version', 'before');
  assert.equal(audition.code, 0);
  assert.equal(requested?.pathname, '/api/audio/transactions/tx1/before');
  assert.deepEqual(await readFile(file), wav);
});

test('audio stats report level, silence boundaries, and windows', () => {
  const stats = analyzeWav(pcmWav(0.5, 1), 0.5);
  assert.equal(stats.durationSeconds, 1.5);
  assert.equal(stats.channels, 2);
  assert.ok(Math.abs(stats.peakDbfs - -6) < 0.2, `peak ${stats.peakDbfs}`);
  assert.equal(stats.silent, false);
  assert.ok(Math.abs(stats.leadingSilenceSeconds - 0.5) < 0.01);
  assert.equal(stats.windowRmsDbfs.length, 3);
  assert.equal(stats.windowRmsDbfs[0], -144);
  assert.equal(analyzeWav(pcmWav(1, 0)).silent, true);
});

test('CLI reports a render failure as an error instead of writing a file', async t => {
  const url = await mockEngine(t, (_request, response) => {
    response.statusCode = 500;
    sendJson(response, { ok: false, code: 'render_failed', error: 'Tracktion render failed for beats 0–4' });
  });
  const file = join(await temporaryDirectory(t), 'failed.wav');
  const result = await cli(url, 'render', file, '--end', '4');
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stderr).code, 'render_failed');
  await assert.rejects(readFile(file));
});

test('SDK sends the transaction token with writes inside its transaction, and expectedRevision on begin', async t => {
  const seen: { url: string; token?: string; expected?: string }[] = [];
  const url = await mockEngine(t, (request, response) => {
    seen.push({
      url: request.url ?? '',
      token: request.headers['x-amartrack-transaction'] as string | undefined,
      expected: request.headers['x-amartrack-expected-revision'] as string | undefined,
    });
    if (request.url === '/api/transactions/begin') sendJson(response, { ok: true, transactionId: 'tx1', transactionToken: 'secret' });
    else sendJson(response, { ok: true });
  });
  const studio = new Amartrack(url);
  await studio.transaction({ title: 'Edit', expectedRevision: 7 }, edit => edit.updateNote('c', 'n', { velocity: 80 }));
  await studio.deleteMarker('m1');
  assert.deepEqual(seen, [
    { url: '/api/transactions/begin', token: undefined, expected: '7' },
    { url: '/api/clips/c/notes/n', token: 'secret', expected: undefined },
    { url: '/api/transactions/commit', token: 'secret', expected: undefined },
    { url: '/api/markers/m1?actor=agent', token: undefined, expected: undefined },
  ]);
});

test('CLI surfaces conflict codes and refuses --force for ordinary operations', async t => {
  const url = await mockEngine(t, (_request, response) => {
    response.statusCode = 409;
    sendJson(response, { ok: false, code: 'unsaved_changes', error: 'The open session has unsaved changes', status: { dirty: true } });
  });
  const load = await cli(url, 'load', '/x.tracktionedit');
  assert.equal(load.code, 1);
  assert.deepEqual(JSON.parse(load.stderr), { ok: false, error: 'The open session has unsaved changes', code: 'unsaved_changes', status: { dirty: true } });
  const forced = await cli(url, 'call', 'deleteMarker', '["m1"]', '--force');
  assert.equal(forced.code, 1);
  assert.match(JSON.parse(forced.stderr).error, /--force only applies/);
});

test('cue-next returns context for the oldest open cue and links resolutions to transactions', async t => {
  const session = {
    name: 'Song', tempo: 120, timeSigNumerator: 4, timeSigDenominator: 4, keyRoot: 5, keyScale: 'minor', lengthBeats: 64, revision: 9,
    tracks: [{
      id: 'keys', name: 'Keys', type: 'midi', instrumentPreset: 'rhodes', volumeDb: 0, pan: 0, mute: false, solo: false, plugins: [],
      clips: [{ id: 'c1', trackId: 'keys', type: 'midi', name: 'Chords', startBeat: 0, lengthBeats: 32, muted: false,
        notes: [{ id: 'n1', pitch: 60, startBeat: 17, lengthBeats: 1, velocity: 90 }, { id: 'n2', pitch: 72, startBeat: 2, lengthBeats: 1, velocity: 90 }] }],
    }, {
      id: 'vox', name: 'Vox', type: 'audio', instrumentPreset: 'none', volumeDb: 0, pan: 0, mute: false, solo: false, plugins: [],
      clips: [{ id: 'take', trackId: 'vox', type: 'audio', name: 'Take 1', startBeat: 16, lengthBeats: 8, muted: false, offsetSeconds: 1.5, sourceEndSeconds: 5.5 }],
    }],
  };
  const cue = { id: 'cue1', text: 'Answer this', kind: 'sample', trackId: 'keys', clipId: 'take', startBeat: 16, endBeat: 24, status: 'open' };
  const patches: unknown[] = [];
  const url = await mockEngine(t, async (request, response) => {
    if (request.url === '/api/session') return sendJson(response, { ok: true, session });
    if (request.url?.startsWith('/api/cues/next')) return sendJson(response, { ok: true, cue });
    let body = '';
    for await (const chunk of request) body += chunk;
    patches.push({ url: request.url, body: JSON.parse(body) });
    sendJson(response, { ok: true, cue: { ...cue, ...JSON.parse(body) } });
  });
  const next = await cli(url, '--server-url', url, 'cue-next', '--wait', '1', '--ack');
  assert.equal(next.code, 0, next.stderr);
  const brief = JSON.parse(next.stdout);
  assert.equal(brief.revision, 9);
  assert.deepEqual(brief.range.bars, { first: 5, last: 6 });
  assert.deepEqual(brief.range.seconds, { start: 8, end: 12 });
  assert.equal(brief.track.name, 'Keys');
  assert.equal(brief.sampleClip.offsetSeconds, 1.5);
  assert.equal(brief.clips.find((c: { id: string }) => c.id === 'c1').notesInRange, 1);
  const done = await cli(url, '--server-url', url, 'cue-done', 'cue1', 'Added a reply', '--transaction', 'tx7');
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(patches, [
    { url: '/api/cues/cue1', body: { status: 'seen' } },
    { url: '/api/cues/cue1', body: { status: 'done', agentNote: 'Added a reply', transactionId: 'tx7' } },
  ]);
});

test('call --dry-run sends the dry-run header and operations --schema attaches engine fields', async t => {
  const seen: (string | undefined)[] = [];
  const url = await mockEngine(t, (request, response) => {
    if (request.url === '/api/schema') {
      return sendJson(response, { ok: true, schemas: { updateClip: { type: 'object', properties: { gainDb: { type: 'number' } } }, note: { type: 'object' } } });
    }
    seen.push(request.headers['x-amartrack-dry-run'] as string | undefined);
    sendJson(response, { ok: true, dryRun: true });
  });
  const dry = await cli(url, 'call', 'deleteMarker', '["m1"]', '--dry-run');
  assert.equal(dry.code, 0, dry.stderr);
  assert.deepEqual(seen, ['true']);
  const ops = JSON.parse((await cli(url, 'operations', '--schema')).stdout);
  assert.deepEqual(ops.operations.find((o: { name: string }) => o.name === 'updateClip').fields.properties, { gainDb: { type: 'number' } });
  assert.deepEqual(ops.note, { type: 'object' });
});

test('automation, compact, collect and passage audio reach the right engine routes', async t => {
  const seen: { method?: string; url?: string; compact?: string; body?: unknown }[] = [];
  const url = await mockEngine(t, async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    seen.push({ method: request.method, url: request.url, compact: request.headers['x-amartrack-compact'] as string | undefined, body: body ? JSON.parse(body) : undefined });
    if (request.url?.startsWith('/api/audio/')) {
      response.setHeader('Content-Type', 'audio/wav');
      return response.end(pcmWav(0, 0.5));
    }
    sendJson(response, { ok: true, revision: 5 });
  });
  const lane = JSON.stringify(['trk', { target: 'pan', points: [{ beat: 0, value: -1 }, { beat: 8, value: 1, curve: 0.3 }] }]);
  assert.equal((await cli(url, 'call', 'setAutomation', lane, '--compact')).code, 0);
  assert.equal((await cli(url, 'collect', '--zip')).code, 0);
  const file = join(await temporaryDirectory(t), 'p.wav');
  assert.equal((await cli(url, 'render', file, '--transaction', 'tx1', '--version', 'after', '--scope', 'passage')).code, 0);
  assert.deepEqual(seen, [
    { method: 'PUT', url: '/api/tracks/trk/automation', compact: '1', body: { target: 'pan', points: [{ beat: 0, value: -1 }, { beat: 8, value: 1, curve: 0.3 }], actor: 'agent' } },
    { method: 'POST', url: '/api/session/collect', compact: undefined, body: { zip: true } },
    { method: 'GET', url: '/api/audio/transactions/tx1/after?scope=passage', compact: undefined, body: undefined },
  ]);
});

test('revert --dry-run previews, and a conflict reports its conflict list', async t => {
  const seen: (string | undefined)[] = [];
  const url = await mockEngine(t, (request, response) => {
    seen.push(request.headers['x-amartrack-dry-run'] as string | undefined);
    if (request.url === '/api/transactions/tx1/revert') {
      return sendJson(response, { ok: true, dryRun: true, plan: [{ id: 'clp_1', action: 'recreate' }] });
    }
    response.statusCode = 409;
    sendJson(response, { ok: false, code: 'revert_conflict', error: 'Cannot revert tx2', conflicts: [{ id: 'nt_4', reason: 'changed after this transaction' }] });
  });
  const preview = await cli(url, 'revert', 'tx1', '--dry-run');
  assert.equal(preview.code, 0, preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout).plan, [{ id: 'clp_1', action: 'recreate' }]);
  const refused = await cli(url, 'revert', 'tx2');
  assert.equal(refused.code, 1);
  assert.deepEqual(JSON.parse(refused.stderr), { ok: false, error: 'Cannot revert tx2', code: 'revert_conflict', conflicts: [{ id: 'nt_4', reason: 'changed after this transaction' }] });
  assert.deepEqual(seen, ['true', undefined]);
});
