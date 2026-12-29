#!/usr/bin/env node
/**
 * `amartrack` entry point.
 *
 * Studio lifecycle commands (up, down, logs, doctor) live here. Every other
 * command is handed to the session CLI in main.ts unchanged, so agents keep
 * one command: `amartrack <command>`.
 */
import { execFile, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Exit quietly when output is piped into something that closes early (e.g. `| head`).
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const IMAGE = process.env.AMARTRACK_IMAGE || 'amartrack-studio:latest';
const CONTAINER = process.env.AMARTRACK_CONTAINER || 'amartrack-studio';
const SERVER_PORT = Number(process.env.AMARTRACK_SERVER_PORT || 48090);
const ENGINE_PORT = Number(process.env.AMARTRACK_ENGINE_PORT || 48080);
const SERVER_URL = (process.env.AMARTRACK_SERVER_URL || `http://127.0.0.1:${SERVER_PORT}`).replace(/\/$/, '');
const ENGINE_URL = (process.env.AMARTRACK_ENGINE_URL || `http://127.0.0.1:${ENGINE_PORT}`).replace(/\/$/, '');

const STUDIO_HELP = `Studio commands
  up [--workspace DIR] [--image IMAGE]   Start the studio container (reuses an existing one)
  down                                   Stop the studio container (sessions stay in the workspace)
  logs [--follow]                        Show studio and engine logs
  doctor [--json]                        Check Node, Docker, the studio, the engine and the CLI connection
  init [DIR] [--claude] [--codex] [--global]
                                         Install the Amartrack agent skill into a project: a Claude Code skill
                                         (.claude/skills/amartrack) and an AGENTS.md section for Codex and others.
                                         --global installs the Claude skill in ~/.claude/skills instead

Environment
  AMARTRACK_IMAGE (default ${IMAGE}), AMARTRACK_CONTAINER (default ${CONTAINER}),
  AMARTRACK_WORKSPACE, AMARTRACK_SERVER_URL, AMARTRACK_ENGINE_URL
`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function docker(...args: string[]): Promise<string> {
  const { stdout } = await run('docker', args, { maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim();
}

async function containerState(): Promise<'running' | 'stopped' | 'missing'> {
  try {
    const state = await docker('inspect', '-f', '{{.State.Running}}', CONTAINER);
    return state === 'true' ? 'running' : 'stopped';
  } catch {
    return 'missing';
  }
}

async function getJson(url: string, timeoutMs = 2500): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Prefer a workspace in the current directory (a repo checkout), else ~/.amartrack. */
function defaultWorkspace(): string {
  if (process.env.AMARTRACK_WORKSPACE) return resolve(process.env.AMARTRACK_WORKSPACE);
  const local = resolve('.amartrack');
  return existsSync(local) ? local : join(homedir(), '.amartrack');
}

async function waitForHealth(timeoutMs = 60_000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await getJson(`${SERVER_URL}/api/engine/health`)) return true;
    await new Promise((r) => setTimeout(r, 750));
  }
  return false;
}

function out(value: unknown) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function up(args: string[]) {
  const image = flag(args, '--image') || IMAGE;
  const state = await containerState();
  if (state === 'running') {
    out({ ok: true, status: 'already_running', container: CONTAINER, studio: SERVER_URL, engine: ENGINE_URL });
    return;
  }
  if (state === 'stopped') {
    await docker('start', CONTAINER);
  } else {
    const workspace = resolve(flag(args, '--workspace') || defaultWorkspace());
    mkdirSync(workspace, { recursive: true });
    try {
      await docker('image', 'inspect', image);
    } catch {
      process.stderr.write(`Pulling ${image}…\n`);
      try {
        await docker('pull', image);
      } catch {
        throw Object.assign(new Error(`Image ${image} is not available locally and could not be pulled. Build it with "docker build -t ${image} ." in the amartrack repo, or set AMARTRACK_IMAGE.`), { code: 'image_missing' });
      }
    }
    await docker(
      'run', '-d', '--name', CONTAINER, '--init', '--restart', 'unless-stopped',
      '-p', `127.0.0.1:${SERVER_PORT}:48090`, '-p', `127.0.0.1:${ENGINE_PORT}:48080`,
      '-v', `${workspace}:/app/.amartrack`,
      image
    );
  }
  const healthy = await waitForHealth();
  if (!healthy) {
    throw Object.assign(new Error(`The studio container started but did not become healthy. Run "amartrack logs".`), { code: 'unhealthy' });
  }
  out({ ok: true, status: state === 'stopped' ? 'started' : 'created', container: CONTAINER, studio: SERVER_URL, engine: ENGINE_URL });
}

async function down() {
  const state = await containerState();
  if (state !== 'running') {
    out({ ok: true, status: state === 'missing' ? 'not_installed' : 'already_stopped' });
    return;
  }
  // Ask the engine to save first when it supports it; the engine also autosaves.
  await fetch(`${ENGINE_URL}/api/session/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000) }).catch(() => {});
  await docker('stop', CONTAINER);
  out({ ok: true, status: 'stopped', container: CONTAINER });
}

function logs(args: string[]) {
  const child = spawn('docker', ['logs', ...(args.includes('--follow') || args.includes('-f') ? ['-f'] : ['--tail', '200']), CONTAINER], {
    stdio: 'inherit',
  });
  child.on('exit', (code) => {
    process.exitCode = code ?? 0;
  });
}

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

async function doctor(args: string[]) {
  const checks: Check[] = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'node',
    ok: nodeMajor >= 20,
    detail: `Node ${process.versions.node}`,
    fix: nodeMajor >= 20 ? undefined : 'Install Node 20 or newer.',
  });

  let dockerOk = false;
  try {
    const v = await docker('version', '--format', '{{.Server.Version}}');
    dockerOk = true;
    checks.push({ name: 'docker', ok: true, detail: `Docker ${v}` });
  } catch {
    checks.push({ name: 'docker', ok: false, detail: 'Docker is not available', fix: 'Install Docker and make sure the daemon is running.' });
  }

  if (dockerOk) {
    const state = await containerState();
    checks.push({
      name: 'container',
      ok: state === 'running',
      detail: `${CONTAINER}: ${state}`,
      fix: state === 'running' ? undefined : 'Run "amartrack up".',
    });
  }

  const server = await getJson(`${SERVER_URL}/api/engine/health`);
  checks.push({
    name: 'studio',
    ok: !!server,
    detail: server ? `Web studio at ${SERVER_URL}` : `No studio at ${SERVER_URL}`,
    fix: server ? undefined : 'Run "amartrack up", or set AMARTRACK_SERVER_URL.',
  });

  const engine = await getJson(`${ENGINE_URL}/api/health`);
  const session = engine?.session as { sessionName?: string; revision?: number; dirty?: boolean; lock?: unknown } | undefined;
  checks.push({
    name: 'engine',
    ok: !!engine,
    detail: engine
      ? `${engine.engine ?? 'Engine'} at ${ENGINE_URL}${session ? ` · "${session.sessionName}" rev ${session.revision}${session.dirty ? ' (unsaved)' : ''}${session.lock ? ' (agent transaction open)' : ''}` : ''}`
      : `No engine at ${ENGINE_URL}`,
    fix: engine ? undefined : 'Run "amartrack up", or set AMARTRACK_ENGINE_URL.',
  });
  if (engine && !session) {
    checks.push({
      name: 'engine_version',
      ok: false,
      detail: 'The running engine predates session safety (no status in /api/health)',
      fix: 'Save your session, rebuild the image, then "amartrack down && amartrack up".',
    });
  }

  const cues = await getJson(`${SERVER_URL}/api/cues`);
  checks.push({
    name: 'cues',
    ok: !!cues,
    detail: cues ? `Cue inbox reachable (${(cues.cues as unknown[] | undefined)?.length ?? 0} open)` : 'Cue inbox unreachable',
    fix: cues ? undefined : 'The studio server provides cues; run "amartrack up".',
  });

  const ok = checks.every((c) => c.ok);
  if (args.includes('--json')) {
    out({ ok, checks });
  } else {
    for (const c of checks) {
      process.stdout.write(`${c.ok ? '✓' : '✗'} ${c.name.padEnd(15)} ${c.detail}\n${c.fix ? `  → ${c.fix}\n` : ''}`);
    }
    process.stdout.write(ok ? '\nReady. Agents can run "amartrack inspect".\n' : '\nNot ready yet. Follow the steps above.\n');
  }
  if (!ok) process.exitCode = 1;
}


/** Where the skill ships: next to the package (npm install) or in the repo checkout. */
function skillSource(): { skill: string; manual: string } {
  const here = dirname(fileURLToPath(import.meta.url)); // .../server/dist/cli
  const candidates = [
    { skill: resolve(here, '../../skill'), manual: resolve(here, '../../skill/reference/cli.md') },
    { skill: resolve(here, '../../../skills/amartrack'), manual: resolve(here, '../../../docs/agent-cli.md') },
  ];
  const found = candidates.find((c) => existsSync(join(c.skill, 'SKILL.md')) && existsSync(c.manual));
  if (!found) throw Object.assign(new Error('The Amartrack skill files were not found next to the CLI.'), { code: 'skill_missing' });
  return found;
}

const AGENTS_BEGIN = '<!-- amartrack:begin -->';
const AGENTS_END = '<!-- amartrack:end -->';

async function init(args: string[]) {
  const positional = args.find((a) => !a.startsWith('--'));
  const project = resolve(positional || '.');
  const wantClaude = args.includes('--claude') || !args.includes('--codex');
  const wantCodex = args.includes('--codex') || !args.includes('--claude');
  const { skill, manual } = skillSource();
  const written: string[] = [];

  const skillDir = args.includes('--global')
    ? join(homedir(), '.claude', 'skills', 'amartrack')
    : join(project, '.claude', 'skills', 'amartrack');
  // Codex reads AGENTS.md; it links into the same reference files, so install them either way.
  mkdirSync(skillDir, { recursive: true });
  cpSync(skill, skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'reference', 'cli.md'),
    readFileSync(manual, 'utf8').replaceAll('npm run --silent cli -- ', 'amartrack ').replaceAll('npm run --silent cli --', 'amartrack')
  );
  if (wantClaude) written.push(join(skillDir, 'SKILL.md'));
  written.push(join(skillDir, 'reference'));

  if (wantCodex) {
    const body = readFileSync(join(skill, 'SKILL.md'), 'utf8')
      .replace(/^---[\s\S]*?---\s*/, '')
      .replaceAll('](reference/', `](${relativeLink(project, join(skillDir, 'reference'))}/`);
    const section = `${AGENTS_BEGIN}\n${body.trim()}\n${AGENTS_END}\n`;
    const agentsPath = join(project, 'AGENTS.md');
    const existing = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
    const start = existing.indexOf(AGENTS_BEGIN);
    const end = existing.indexOf(AGENTS_END);
    const next =
      start >= 0 && end > start
        ? existing.slice(0, start) + section + existing.slice(end + AGENTS_END.length + 1)
        : `${existing}${existing && !existing.endsWith('\n\n') ? (existing.endsWith('\n') ? '\n' : '\n\n') : ''}${section}`;
    writeFileSync(agentsPath, next);
    written.push(agentsPath);
  }

  out({
    ok: true,
    installed: written,
    next: 'Start Claude Code or Codex in this project and ask it to work on the Amartrack session; it will run "amartrack doctor" and follow the cue loop.',
  });
}

function relativeLink(from: string, to: string): string {
  const rel = to.startsWith(from + '/') ? to.slice(from.length + 1) : to;
  return rel.split('\\').join('/');
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  try {
    switch (command) {
      case 'up':
        return await up(args);
      case 'down':
        return await down();
      case 'logs':
        return logs(args);
      case 'doctor':
        return await doctor(args);
      case 'init':
        return await init(args);
      default:
        if (!command || command === 'help' || command === '--help' || command === '-h') {
          process.stdout.write(`${STUDIO_HELP}\n`);
        }
        // Session commands: hand over to the existing CLI, which reads process.argv itself.
        await import('./main.js');
    }
  } catch (error) {
    const err = error as Error & { code?: string };
    process.stderr.write(`${JSON.stringify({ ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) })}\n`);
    process.exitCode = 1;
  }
}

await main();
