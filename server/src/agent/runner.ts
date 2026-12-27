import { EngineClient } from '../engineClient.js';
import { AgentToolCallLog, ProviderConfig, SessionState, TransactionRecord } from '../types.js';
import { executeStudioTool, STUDIO_TOOLS, summarizeSessionForAgent } from './tools.js';
import { runLocalComposerAgent } from './localComposer.js';

const SYSTEM_PROMPT = `You are Amartrack Co-Producer, an expert music producer, arranger, and mixing engineer working directly inside a live Tracktion Engine DAW session alongside a musician.

Guidelines:
- Always inspect or respect the current session's tempo, key, scale, and existing tracks unless asked to start fresh.
- Use the provided Tracktion Engine tools to create tracks, compose musical MIDI clips (with rich voicings, velocity dynamics, and groove), edit audio clips, apply transforms (humanize/quantize/transpose), add Tracktion FX plugins (reverb, delay, compressor, equaliser, chorus), and balance the mix.
- Keep drum notes on GM pitches: 36=Kick, 37=Rim, 38=Snare, 39=Clap, 42=ClosedHat, 46=OpenHat, 49=Crash.
- After making edits, summarize clearly what you changed so the musician can audition, inspect diffs, or revert.`;

async function runOpenAICompatibleLoop(
  engine: EngineClient,
  prompt: string,
  config: ProviderConfig,
  sessionSummary: Record<string, unknown>
): Promise<{ reply: string; toolCalls: AgentToolCallLog[] }> {
  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = config.model || 'gpt-4o-mini';
  const toolCalls: AgentToolCallLog[] = [];

  const messages: any[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Current session state:\n${JSON.stringify(sessionSummary, null, 2)}\n\nMusician request: ${prompt}`,
    },
  ];

  const tools = STUDIO_TOOLS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  for (let step = 0; step < 8; step++) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', temperature: 0.7 }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API error (${res.status}): ${await res.text()}`);
    }
    const data: any = await res.json();
    const msg = data.choices?.[0]?.message;
    if (!msg) break;
    messages.push(msg);

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      return { reply: msg.content || 'Session updated.', toolCalls };
    }

    for (const tc of msg.tool_calls) {
      const fnName = tc.function?.name;
      let args: Record<string, any> = {};
      try {
        args = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        args = {};
      }
      const out = await executeStudioTool(engine, fnName, args);
      toolCalls.push({ tool: fnName, args, resultSummary: out.summary, ok: out.ok });
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(out),
      });
    }
  }

  return { reply: 'Completed multi-step session edits.', toolCalls };
}

async function runAnthropicLoop(
  engine: EngineClient,
  prompt: string,
  config: ProviderConfig,
  sessionSummary: Record<string, unknown>
): Promise<{ reply: string; toolCalls: AgentToolCallLog[] }> {
  const model = config.model || 'claude-sonnet-4-20250514';
  const toolCalls: AgentToolCallLog[] = [];

  const messages: any[] = [
    {
      role: 'user',
      content: `Current session state:\n${JSON.stringify(sessionSummary, null, 2)}\n\nMusician request: ${prompt}`,
    },
  ];

  const tools = STUDIO_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));

  for (let step = 0; step < 8; step++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey || '',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        messages,
        tools,
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API error (${res.status}): ${await res.text()}`);
    }
    const data: any = await res.json();
    const content = data.content || [];
    messages.push({ role: 'assistant', content });

    const toolUses = content.filter((b: any) => b.type === 'tool_use');
    if (toolUses.length === 0) {
      const text = content
        .filter((b: any) => b.type === 'text')
        .map((b: any) => b.text)
        .join('\n');
      return { reply: text || 'Session updated.', toolCalls };
    }

    const toolResults: any[] = [];
    for (const tu of toolUses) {
      const out = await executeStudioTool(engine, tu.name, tu.input || {});
      toolCalls.push({ tool: tu.name, args: tu.input || {}, resultSummary: out.summary, ok: out.ok });
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: JSON.stringify(out),
      });
    }
    messages.push({ role: 'user', content: toolResults });
  }

  return { reply: 'Completed multi-step session edits.', toolCalls };
}

async function runGeminiLoop(
  engine: EngineClient,
  prompt: string,
  config: ProviderConfig,
  sessionSummary: Record<string, unknown>
): Promise<{ reply: string; toolCalls: AgentToolCallLog[] }> {
  const model = config.model || 'gemini-2.5-flash';
  const apiKey = config.apiKey || '';
  const toolCalls: AgentToolCallLog[] = [];

  const contents: any[] = [
    {
      role: 'user',
      parts: [
        {
          text: `${SYSTEM_PROMPT}\n\nCurrent session state:\n${JSON.stringify(sessionSummary, null, 2)}\n\nMusician request: ${prompt}`,
        },
      ],
    },
  ];

  const tools = [
    {
      functionDeclarations: STUDIO_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    },
  ];

  for (let step = 0; step < 8; step++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents, tools }),
      }
    );
    if (!res.ok) {
      throw new Error(`Gemini API error (${res.status}): ${await res.text()}`);
    }
    const data: any = await res.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    contents.push({ role: 'model', parts });

    const fnCalls = parts.filter((p: any) => p.functionCall);
    if (fnCalls.length === 0) {
      const text = parts
        .filter((p: any) => p.text)
        .map((p: any) => p.text)
        .join('\n');
      return { reply: text || 'Session updated.', toolCalls };
    }

    const responseParts: any[] = [];
    for (const fc of fnCalls) {
      const { name, args } = fc.functionCall;
      const out = await executeStudioTool(engine, name, args || {});
      toolCalls.push({ tool: name, args: args || {}, resultSummary: out.summary, ok: out.ok });
      responseParts.push({
        functionResponse: { name, response: { result: out } },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return { reply: 'Completed multi-step session edits.', toolCalls };
}

export async function runAgentTurn(
  engine: EngineClient,
  prompt: string,
  config: ProviderConfig
): Promise<{
  reply: string;
  toolCalls: AgentToolCallLog[];
  transaction: TransactionRecord | null;
  session: SessionState;
}> {
  const title = prompt.length > 56 ? prompt.slice(0, 53) + '...' : prompt;

  // Wrap entire agent turn in an atomic Tracktion Engine Transaction so we capture
  // Before/After A/B audio, granular semantic diffs, and single-click Keep/Revert!
  await engine.beginTransaction('agent', title, prompt);

  try {
    let reply = '';
    let toolCalls: AgentToolCallLog[] = [];

    const useExternalLLM = config.provider !== 'local' && (config.apiKey || config.provider === 'openai_compatible');
    if (!useExternalLLM) {
      const localRes = await runLocalComposerAgent(engine, prompt);
      reply = localRes.reply;
      toolCalls = localRes.toolCalls;
    } else {
      const { session } = await engine.getSession();
      const summary = summarizeSessionForAgent(session);
      if (config.provider === 'anthropic') {
        const r = await runAnthropicLoop(engine, prompt, config, summary);
        reply = r.reply;
        toolCalls = r.toolCalls;
      } else if (config.provider === 'gemini') {
        const r = await runGeminiLoop(engine, prompt, config, summary);
        reply = r.reply;
        toolCalls = r.toolCalls;
      } else {
        const r = await runOpenAICompatibleLoop(engine, prompt, config, summary);
        reply = r.reply;
        toolCalls = r.toolCalls;
      }
    }

    const committed = await engine.commitTransaction();
    return {
      reply,
      toolCalls,
      transaction: committed.transaction ?? null,
      session: committed.session,
    };
  } catch (err) {
    await engine.abortTransaction().catch(() => {});
    throw err;
  }
}
