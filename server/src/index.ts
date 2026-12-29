import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EngineClient } from './engineClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const ENGINE_PORT = Number(process.env.AMARTRACK_ENGINE_PORT || 48080);
const ENGINE_HOST = process.env.AMARTRACK_ENGINE_HOST || '127.0.0.1';
const SERVER_PORT = Number(process.env.AMARTRACK_SERVER_PORT || 48090);
const SERVER_HOST = process.env.AMARTRACK_SERVER_HOST || '127.0.0.1';
const ENGINE_URL = process.env.AMARTRACK_ENGINE_URL || `http://127.0.0.1:${ENGINE_PORT}`;
const WORKSPACE_DIR = path.resolve(REPO_ROOT, process.env.AMARTRACK_WORKSPACE || '.amartrack');
const AUDIO_UPLOAD_DIR = path.join(WORKSPACE_DIR, 'assets', 'audio');

fs.mkdirSync(AUDIO_UPLOAD_DIR, { recursive: true });

const engineClient = new EngineClient(ENGINE_URL);
let engineProc: ChildProcess | null = null;

function findEngineBinary(): string | null {
  const candidates = [
    path.join(REPO_ROOT, 'build', 'engine', 'amartrack-engine_artefacts', 'Release', 'amartrack-engine'),
    path.join(REPO_ROOT, 'build', 'engine', 'amartrack-engine_artefacts', 'amartrack-engine'),
    path.join(REPO_ROOT, 'build', 'engine', 'amartrack-engine'),
    path.join(REPO_ROOT, 'build', 'amartrack-engine'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function ensureEngineRunning(): Promise<void> {
  try {
    await engineClient.health();
    console.log(`[amartrack-server] Connected to existing Tracktion Engine at ${ENGINE_URL}`);
    return;
  } catch {
    // Need to spawn engine
  }

  const bin = findEngineBinary();
  if (!bin) {
    console.warn('[amartrack-server] amartrack-engine binary not found yet. Build it with `npm run build:engine`.');
    return;
  }

  console.log(`[amartrack-server] Launching Tracktion Engine: ${bin}`);
  engineProc = spawn(
    bin,
    ['--host', ENGINE_HOST, '--port', String(ENGINE_PORT), '--workspace', WORKSPACE_DIR],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  engineProc.stdout?.on('data', (d) => process.stdout.write(d));
  engineProc.stderr?.on('data', (d) => process.stderr.write(d));
  engineProc.on('exit', (code) => {
    console.log(`[amartrack-server] amartrack-engine exited (code ${code})`);
    engineProc = null;
  });

  // Wait up to 15s for health endpoint
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      await engineClient.health();
      console.log(`[amartrack-server] Tracktion Engine is ready on ${ENGINE_URL}`);
      return;
    } catch {
      // retry
    }
  }
  console.error('[amartrack-server] Timed out waiting for amartrack-engine to start.');
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AUDIO_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${safe}`);
    },
  }),
});

// Upload WAV file and attach it directly as a Tracktion Engine WaveAudioClip!
app.post('/api/audio/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ ok: false, error: 'No audio file uploaded' });
      return;
    }
    const trackId = String(req.body.trackId || '');
    const startBeat = Number(req.body.startBeat || 0);
    const clipName = String(req.body.name || path.parse(req.file.originalname).name);

    let targetTrackId = trackId;
    if (!targetTrackId) {
      const created = await engineClient.addTrack({
        name: clipName,
        type: 'audio',
        instrumentPreset: 'none',
        color: '#10b981',
        actor: 'musician',
      });
      targetTrackId = created.track.id;
    }

    const result = await engineClient.addAudioClip(targetTrackId, {
      name: clipName,
      sourceFile: req.file.path,
      startBeat,
      actor: 'musician',
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
});

// Portable project export: the engine collects the session and its media into
// <workspace>/exports/<name>-<time>/ and a .zip beside it; the browser downloads the zip.
const EXPORTS_DIR = path.join(WORKSPACE_DIR, 'exports');
app.post('/api/export/bundle', async (_req, res) => {
  try {
    const upstream = await fetch(`${ENGINE_URL}/api/session/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zip: true }),
    });
    const out = (await upstream.json()) as {
      ok?: boolean; error?: string; zip?: string; zipError?: string; complete?: boolean; missing?: string[]; assets?: number;
    };
    if (!upstream.ok || !out.ok) {
      res.status(upstream.status >= 400 ? upstream.status : 500).json({ ok: false, error: out.error || 'Export failed' });
      return;
    }
    if (!out.zip) {
      res.status(500).json({ ok: false, error: out.zipError || 'The bundle was written but could not be zipped' });
      return;
    }
    const zip = path.resolve(out.zip);
    if (path.dirname(zip) !== path.resolve(EXPORTS_DIR) || !fs.existsSync(zip)) {
      // Engine on another host: the bundle exists there, but this server can't serve it.
      res.json({ ok: true, complete: out.complete, missing: out.missing ?? [], assets: out.assets, enginePath: out.zip });
      return;
    }
    const name = path.basename(zip);
    res.json({
      ok: true, complete: out.complete, missing: out.missing ?? [], assets: out.assets, file: name,
      downloadUrl: `/api/export/download/${encodeURIComponent(name)}`,
    });
  } catch (err: any) {
    res.status(502).json({ ok: false, error: `Tracktion Engine unreachable: ${err?.message || String(err)}` });
  }
});
app.get('/api/export/download/:name', (req, res) => {
  const name = req.params.name;
  // Only plain .zip file names directly inside the exports directory.
  if (name !== path.basename(name) || !name.toLowerCase().endsWith('.zip')) {
    res.status(400).json({ ok: false, error: 'Invalid export name' });
    return;
  }
  const file = path.join(EXPORTS_DIR, name);
  if (!fs.existsSync(file)) {
    res.status(404).json({ ok: false, error: `Export not found: ${name}` });
    return;
  }
  res.download(file, name);
});

// Cues: the musician's marks and notes for the background agent.
// The agent reads them through the Amartrack CLI (cues / cue-ack / cue-done).
interface Cue {
  id: string;
  text: string;
  kind: 'note' | 'sample';
  trackId?: string | null;
  clipId?: string | null;
  startBeat?: number | null;
  endBeat?: number | null;
  status: 'open' | 'seen' | 'done';
  createdAt: string;
  updatedAt: string;
  agentNote?: string;
  /** Transaction(s) the agent made for this cue; shown with the review card. */
  transactionIds?: string[];
}
const CUES_FILE = path.join(WORKSPACE_DIR, 'cues.json');
let cues: Cue[] = [];
try {
  cues = JSON.parse(fs.readFileSync(CUES_FILE, 'utf8'));
} catch {
  cues = [];
}
const saveCues = () => {
  const temporary = `${CUES_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(cues, null, 2));
  fs.renameSync(temporary, CUES_FILE);
};
// Long-poll waiters for GET /api/cues/next.
const cueWaiters = new Set<() => void>();
const wakeCueWaiters = () => {
  for (const wake of [...cueWaiters]) wake();
};
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

app.get('/api/cues', (req, res) => {
  const all = req.query.all === '1' || req.query.all === 'true';
  res.json({ ok: true, cues: all ? cues : cues.filter((c) => c.status !== 'done') });
});
// Oldest open cue (not yet acknowledged). With ?wait=SECONDS (max 300), waits for one.
app.get('/api/cues/next', (req, res) => {
  const pick = () => cues.find((c) => c.status === 'open');
  const found = pick();
  const wait = Math.min(300, Math.max(0, Number(req.query.wait) || 0));
  if (found || !wait) {
    res.json({ ok: true, cue: found ?? null });
    return;
  }
  let finished = false;
  const finish = (cue: Cue | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    cueWaiters.delete(wake);
    res.json({ ok: true, cue });
  };
  const wake = () => {
    const cue = pick();
    if (cue) finish(cue);
  };
  const timer = setTimeout(() => finish(null), wait * 1000);
  cueWaiters.add(wake);
  req.on('close', () => {
    finished = true;
    clearTimeout(timer);
    cueWaiters.delete(wake);
  });
});
app.get('/api/cues/:id', (req, res) => {
  const cue = cues.find((c) => c.id === req.params.id);
  if (!cue) {
    res.status(404).json({ ok: false, error: `Cue not found: ${req.params.id}` });
    return;
  }
  res.json({ ok: true, cue });
});
app.post('/api/cues', (req, res) => {
  const b = req.body || {};
  const text = String(b.text || '').trim();
  if (!text) {
    res.status(400).json({ ok: false, error: 'Cue text is required' });
    return;
  }
  const now = new Date().toISOString();
  const cue: Cue = {
    id: `cue_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text,
    kind: b.kind === 'sample' ? 'sample' : 'note',
    trackId: b.trackId || null,
    clipId: b.clipId || null,
    startBeat: num(b.startBeat),
    endBeat: num(b.endBeat),
    status: 'open',
    createdAt: now,
    updatedAt: now,
  };
  cues.push(cue);
  saveCues();
  wakeCueWaiters();
  res.json({ ok: true, cue });
});
app.patch('/api/cues/:id', (req, res) => {
  const cue = cues.find((c) => c.id === req.params.id);
  if (!cue) {
    res.status(404).json({ ok: false, error: `Cue not found: ${req.params.id}` });
    return;
  }
  const b = req.body || {};
  if (['open', 'seen', 'done'].includes(b.status)) cue.status = b.status;
  if (typeof b.text === 'string' && b.text.trim()) cue.text = b.text.trim();
  if (typeof b.agentNote === 'string') cue.agentNote = b.agentNote;
  if (typeof b.transactionId === 'string' && b.transactionId) {
    cue.transactionIds = [...new Set([...(cue.transactionIds ?? []), b.transactionId])];
  }
  cue.updatedAt = new Date().toISOString();
  saveCues();
  if (cue.status === 'open') wakeCueWaiters();
  res.json({ ok: true, cue });
});
app.delete('/api/cues/:id', (req, res) => {
  const before = cues.length;
  cues = cues.filter((c) => c.id !== req.params.id);
  saveCues();
  res.json({ ok: before !== cues.length });
});

// SSE proxy from amartrack-engine -> browser UI
app.get('/api/engine/events', async (req, res) => {
  try {
    const upstream = await fetch(`${ENGINE_URL}/api/events`, {
      headers: { Accept: 'text/event-stream' },
    });
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const reader = upstream.body?.getReader();
    if (!reader) {
      res.end();
      return;
    }

    req.on('close', () => {
      reader.cancel().catch(() => {});
    });

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) res.write(Buffer.from(value));
    }
    res.end();
  } catch {
    res.end();
  }
});

// Transparent proxy for all /api/engine/* calls (JSON + binary WAV streaming)
app.use('/api/engine', async (req, res) => {
  const targetUrl = `${ENGINE_URL}/api${req.url}`;
  try {
    const init: RequestInit = {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      init.body = JSON.stringify(req.body ?? {});
    }
    const upstream = await fetch(targetUrl, init);
    const contentType = upstream.headers.get('content-type') || 'application/json';
    const disposition = upstream.headers.get('content-disposition');
    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    if (disposition) res.setHeader('Content-Disposition', disposition);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  } catch (err: any) {
    res.status(502).json({
      ok: false,
      error: `Tracktion Engine unreachable at ${ENGINE_URL}: ${err?.message || String(err)}`,
    });
  }
});

// Serve production Vite build when present
const webDist = path.join(REPO_ROOT, 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

function cleanup() {
  if (engineProc) {
    engineProc.kill('SIGTERM');
    engineProc = null;
  }
}
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

await ensureEngineRunning();
app.listen(SERVER_PORT, SERVER_HOST, () => {
  console.log(`[amartrack-server] Studio server listening on http://${SERVER_HOST}:${SERVER_PORT}`);
});
