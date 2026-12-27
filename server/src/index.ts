import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EngineClient } from './engineClient.js';
import { runAgentTurn } from './agent/runner.js';
import { AgentMessage, ProviderConfig } from './types.js';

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

// Default provider auto-detects env keys, falling back to zero-config Built-in Composer!
let providerConfig: ProviderConfig = {
  provider: process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
      ? 'openai'
      : process.env.GEMINI_API_KEY
        ? 'gemini'
        : 'local',
  apiKey: process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || '',
  model: process.env.AMARTRACK_LLM_MODEL || '',
  baseUrl: process.env.AMARTRACK_LLM_BASE_URL || '',
};

const chatMessages: AgentMessage[] = [
  {
    id: 'welcome_1',
    role: 'assistant',
    timestamp: new Date().toISOString(),
    content:
      'Welcome to **Amartrack Studio** (powered by **Tracktion Engine**).\n\nI can sketch full arrangements, compose melodies, layer pads or basslines, humanize/quantize MIDI, insert Tracktion FX plugins, generate audio stems, and balance your mix. Every edit I make is grouped into a **Change Card** so you can inspect note-level diffs, **A/B audition** before & after, and **Keep** or **Revert** with one click.',
  },
];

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

// AI Agent Chat & Configuration
app.get('/api/agent/messages', (_req, res) => {
  res.json({ ok: true, messages: chatMessages });
});

app.get('/api/agent/config', (_req, res) => {
  res.json({
    ok: true,
    config: {
      provider: providerConfig.provider,
      model: providerConfig.model || '',
      baseUrl: providerConfig.baseUrl || '',
      hasApiKey: Boolean(providerConfig.apiKey),
    },
    mcpSnippet: {
      mcpServers: {
        amartrack: {
          command: 'node',
          args: [path.join(REPO_ROOT, 'server', 'dist', 'mcp', 'mcpServer.js')],
          env: { AMARTRACK_ENGINE_URL: ENGINE_URL },
        },
      },
    },
  });
});

app.post('/api/agent/config', (req, res) => {
  const { provider, apiKey, model, baseUrl } = req.body || {};
  if (provider) providerConfig.provider = provider;
  if (typeof apiKey === 'string' && apiKey.length > 0) providerConfig.apiKey = apiKey;
  if (typeof model === 'string') providerConfig.model = model;
  if (typeof baseUrl === 'string') providerConfig.baseUrl = baseUrl;
  res.json({ ok: true, provider: providerConfig.provider });
});

app.post('/api/agent/chat', async (req, res) => {
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) {
    res.status(400).json({ ok: false, error: 'Prompt is required' });
    return;
  }

  const userMsg: AgentMessage = {
    id: `msg_${Date.now()}_u`,
    role: 'user',
    content: prompt,
    timestamp: new Date().toISOString(),
  };
  chatMessages.push(userMsg);

  try {
    const result = await runAgentTurn(engineClient, prompt, providerConfig);
    const assistantMsg: AgentMessage = {
      id: `msg_${Date.now()}_a`,
      role: 'assistant',
      content: result.reply,
      timestamp: new Date().toISOString(),
      transactionId: result.transaction?.id,
      toolCalls: result.toolCalls,
    };
    chatMessages.push(assistantMsg);

    const hist = await engineClient.getHistory();
    res.json({
      ok: true,
      message: assistantMsg,
      transaction: result.transaction,
      session: result.session,
      history: hist.history,
    });
  } catch (err: any) {
    const errMsg: AgentMessage = {
      id: `msg_${Date.now()}_e`,
      role: 'assistant',
      content: `I hit an issue while editing the session: ${err?.message || String(err)}`,
      timestamp: new Date().toISOString(),
    };
    chatMessages.push(errMsg);
    res.status(500).json({ ok: false, error: err?.message || String(err), message: errMsg });
  }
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
