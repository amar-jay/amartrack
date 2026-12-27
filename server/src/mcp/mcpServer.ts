#!/usr/bin/env node
/**
 * Amartrack Model Context Protocol (MCP) Server over stdio.
 * Allows external AI coding/music agents (Claude Code, Cursor, Codex, Antigravity)
 * to collaborate directly in a live Tracktion Engine session with full diff review & undo!
 */
import readline from 'node:readline';
import { EngineClient } from '../engineClient.js';
import { executeStudioTool, STUDIO_TOOLS } from '../agent/tools.js';

const engine = new EngineClient(process.env.AMARTRACK_ENGINE_URL || 'http://127.0.0.1:48080');

const MCP_TOOLS = [
  ...STUDIO_TOOLS,
  {
    name: 'begin_agent_transaction',
    description:
      'Start a grouped agent edit transaction so multiple edits appear as one reviewable Change Card with Before/After A/B audio in Amartrack Studio.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short description of the musical edit' },
        prompt: { type: 'string', description: 'Optional user intent' },
      },
      required: ['title'],
    },
  },
  {
    name: 'commit_agent_transaction',
    description: 'Commit the active agent edit transaction, computing semantic diffs and rendering A/B audition audio.',
    parameters: { type: 'object', properties: {} },
  },
];

function send(msg: Record<string, unknown>) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req: any) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'amartrack-tracktion-mcp', version: '1.0.0' },
      },
    });
    return;
  }

  if (method === 'notifications/initialized') {
    return;
  }

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.parameters,
        })),
      },
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      let result: any;
      if (toolName === 'begin_agent_transaction') {
        result = await engine.beginTransaction('agent', String(args.title || 'External Agent Edit'), String(args.prompt || ''));
      } else if (toolName === 'commit_agent_transaction') {
        result = await engine.commitTransaction();
      } else {
        result = await executeStudioTool(engine, toolName, args);
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: result?.ok === false,
        },
      });
    } catch (err: any) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
          isError: true,
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    handleRequest(parsed).catch((err) => {
      process.stderr.write(`[amartrack-mcp] Error: ${err?.message || err}\n`);
    });
  } catch (err) {
    process.stderr.write(`[amartrack-mcp] Invalid JSON: ${err}\n`);
  }
});
