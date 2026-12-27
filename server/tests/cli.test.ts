import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Amartrack } from '../src/cli/sdk.js';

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
  const wav = Buffer.from('RIFF\x04\x00\x00\x00WAVE');
  let requested: URL | undefined;
  const url = await mockEngine(t, (request, response) => {
    requested = new URL(request.url ?? '', 'http://localhost');
    response.setHeader('Content-Type', 'audio/wav');
    response.end(wav);
  });
  const file = join(await temporaryDirectory(t), 'range.wav');
  const result = await cli(url, 'render', file, '--start', '8', '--end', '12.5', '--track', 'track-1');
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), { filePath: file, sizeBytes: wav.length });
  assert.equal(requested?.pathname, '/api/audio/mix');
  assert.deepEqual(Object.fromEntries(requested?.searchParams ?? []), { startBeat: '8', endBeat: '12.5', trackId: 'track-1' });
  assert.deepEqual(await readFile(file), wav);

  const audition = await cli(url, 'render', file, '--transaction', 'tx1', '--version', 'before');
  assert.equal(audition.code, 0);
  assert.equal(requested?.pathname, '/api/audio/transactions/tx1/before');
  assert.deepEqual(await readFile(file), wav);
});
