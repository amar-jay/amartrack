import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { EngineClient } from '../src/engineClient.js';

test('engine semantic failures propagate even when HTTP status is 200', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: 'A transaction is already active' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const client = new EngineClient(`http://127.0.0.1:${address.port}`);
    await assert.rejects(client.beginTransaction('agent', 'Conflicting edit'), /already active/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
