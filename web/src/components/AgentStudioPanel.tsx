import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  History,
  Settings,
  Check,
  RotateCcw,
  Volume2,
  Eye,
  ChevronDown,
  ChevronRight,
  Loader2,
  Copy,
  Terminal,
  Wand2,
  Repeat,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { TransactionRecord } from '../types';
import { MarkdownText } from './MarkdownText';

const QUICK_PROMPTS = [
  'Add a soulful glass bell counter-melody',
  'Expand arrangement with a B-section chorus',
  'Humanize the drums and add subtle swing',
  'Add a synth riser leading into bar 5',
  'Sketch an 8-bar deep house track in A minor at 124 BPM',
  'Auto-balance the mix and add reverb to keys',
];

const DiffCard: React.FC<{
  tx: TransactionRecord;
  isActiveReview: boolean;
  auditionMode: 'live' | 'before' | 'after';
  isPlaying: boolean;
  onSelectReview: () => void;
  onAudition: (mode: 'before' | 'after') => void;
  onLoopPassage: () => void;
  onKeep: () => void;
  onRevert: () => void;
  onInspectClip: (clipId: string) => void;
}> = ({
  tx,
  isActiveReview,
  auditionMode,
  isPlaying,
  onSelectReview,
  onAudition,
  onLoopPassage,
  onKeep,
  onRevert,
  onInspectClip,
}) => {
  const [expanded, setExpanded] = useState(tx.status === 'pending_review');
  const d = tx.diff;

  return (
    <div
      className={`rounded-xl border p-3 space-y-2.5 transition ${
        isActiveReview
          ? 'bg-studio-elevated border-violet-400/70 shadow-lg shadow-violet-500/10'
          : 'bg-studio-panel/70 border-studio-border hover:border-studio-borderLight'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <button
          onClick={() => {
            setExpanded((v) => !v);
            onSelectReview();
          }}
          className="text-left flex items-start gap-1.5 min-w-0 flex-1"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-studio-muted mt-0.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-studio-muted mt-0.5 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-semibold ${
                  tx.actor === 'agent'
                    ? 'bg-violet-500/20 text-violet-300 border border-violet-500/35'
                    : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                }`}
              >
                {tx.actor}
              </span>
              <span
                className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${
                  tx.status === 'pending_review'
                    ? 'bg-amber-500/20 text-amber-300'
                    : tx.status === 'reverted'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {tx.status.replace('_', ' ')}
              </span>
            </div>
            <div className="text-xs font-semibold text-studio-text mt-1 leading-snug">
              {tx.title}
            </div>
            <div className="text-[11px] text-studio-muted mt-0.5">{tx.summary}</div>
          </div>
        </button>
      </div>

      {/* Expanded Semantic Diff Breakdown */}
      {expanded && (
        <div className="space-y-1.5 pl-4 text-[11px] border-l border-studio-border ml-1.5">
          {d.tempoChanged && (
            <div className="text-amber-300">
              Tempo: {d.tempoChanged.before} → {d.tempoChanged.after} BPM
            </div>
          )}
          {d.keyChanged && (
            <div className="text-cyan-300">
              Key: {d.keyChanged.before} → {d.keyChanged.after}
            </div>
          )}
          {d.tracksAdded.map((t) => (
            <div key={t.trackId} className="text-emerald-300">
              + Track <strong>{t.name}</strong> ({t.instrumentPreset})
            </div>
          ))}
          {d.tracksRemoved.map((t) => (
            <div key={t.trackId} className="text-rose-300">
              - Track <span className="line-through">{t.name}</span>
            </div>
          ))}
          {d.tracksModified.map((t) => (
            <div key={t.trackId} className="text-studio-text">
              ~ <strong>{t.name}</strong>: <span className="text-studio-muted">{t.changes.join(', ')}</span>
            </div>
          ))}
          {d.clipsAdded.map((c) => (
            <button
              key={c.clipId}
              onClick={() => onInspectClip(c.clipId)}
              className="block text-left text-emerald-300 hover:underline"
            >
              + Clip <strong>{c.name}</strong> on {c.trackName}
              {c.noteCount ? ` (${c.noteCount} notes)` : ''}
            </button>
          ))}
          {d.clipsModified.map((c) => (
            <button
              key={c.clipId}
              onClick={() => onInspectClip(c.clipId)}
              className="block text-left text-violet-300 hover:underline space-x-1"
            >
              <span>
                ~ Clip <strong>{c.name}</strong> ({c.trackName}): {c.changes.join(', ')}
              </span>
              {(c.notesAdded.length > 0 || c.notesRemoved.length > 0 || c.notesModified.length > 0) && (
                <span className="inline-flex items-center gap-1 font-mono text-[9px] ml-1">
                  {c.notesAdded.length > 0 && (
                    <span className="text-emerald-300">+{c.notesAdded.length}</span>
                  )}
                  {c.notesModified.length > 0 && (
                    <span className="text-violet-300">~{c.notesModified.length}</span>
                  )}
                  {c.notesRemoved.length > 0 && (
                    <span className="text-rose-300">-{c.notesRemoved.length}</span>
                  )}
                </span>
              )}
            </button>
          ))}
          {d.pluginsChanged.map((p, idx) => (
            <div key={idx} className="text-cyan-300">
              FX [{p.trackName}]: {p.details}
            </div>
          ))}
        </div>
      )}

      {/* A/B Audition + Passage Loop + Keep / Revert Actions */}
      <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-studio-border/60 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            onClick={() => onAudition('before')}
            title="Audition session BEFORE this change (Key: A)"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold border transition ${
              isActiveReview && auditionMode === 'before' && isPlaying
                ? 'bg-rose-500 text-white border-rose-400'
                : 'bg-studio-bg hover:bg-studio-surface text-studio-muted hover:text-studio-text border-studio-border'
            }`}
          >
            <Volume2 className="w-3 h-3" />
            <span>A: Before</span>
          </button>
          <button
            onClick={() => onAudition('after')}
            title="Audition session AFTER this change (Key: B)"
            className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold border transition ${
              isActiveReview && auditionMode === 'after' && isPlaying
                ? 'bg-emerald-500 text-studio-bg border-emerald-400'
                : 'bg-studio-bg hover:bg-studio-surface text-studio-muted hover:text-studio-text border-studio-border'
            }`}
          >
            <Volume2 className="w-3 h-3" />
            <span>B: After</span>
          </button>
          <button
            onClick={onLoopPassage}
            title="Set loop brace tightly around the bars changed by this edit"
            className="p-1 rounded border bg-studio-bg border-studio-border text-studio-muted hover:text-amber-300 hover:border-amber-500/40 transition"
          >
            <Repeat className="w-3 h-3" />
          </button>
          <button
            onClick={onSelectReview}
            title="Highlight diff overlay in Timeline & Piano Roll"
            className={`p-1 rounded border transition ${
              isActiveReview
                ? 'bg-violet-500/20 border-violet-400/50 text-violet-300'
                : 'bg-studio-bg border-studio-border text-studio-muted hover:text-studio-text'
            }`}
          >
            <Eye className="w-3 h-3" />
          </button>
        </div>

        {tx.status !== 'reverted' && (
          <div className="flex items-center gap-1">
            {tx.status === 'pending_review' && (
              <button
                onClick={onKeep}
                className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold transition"
              >
                <Check className="w-3 h-3" /> Keep
              </button>
            )}
            <button
              onClick={onRevert}
              className="flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-[10px] font-semibold transition"
            >
              <RotateCcw className="w-3 h-3" /> Revert
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const AgentStudioPanel: React.FC = () => {
  const {
    messages,
    history,
    agentBusy,
    rightPanelTab,
    activeReviewTxId,
    auditionMode,
    isPlaying,
    providerConfig,
    mcpSnippet,
    setRightPanelTab,
    sendAgentPrompt,
    setActiveReviewTx,
    setAuditionMode,
    loopTransactionRange,
    togglePlay,
    acceptTransaction,
    revertTransaction,
    selectClip,
    updateProviderConfig,
    setToast,
  } = useStudioStore();

  const [input, setInput] = useState('');
  const [provider, setProvider] = useState(providerConfig.provider);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(providerConfig.model);
  const [baseUrl, setBaseUrl] = useState(providerConfig.baseUrl);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setProvider(providerConfig.provider);
    setModel(providerConfig.model);
    setBaseUrl(providerConfig.baseUrl);
  }, [providerConfig]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, agentBusy]);

  const pendingCount = history.filter((h) => h.status === 'pending_review').length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || agentBusy) return;
    const text = input;
    setInput('');
    await sendAgentPrompt(text);
  };

  const handleAuditionTx = async (txId: string, mode: 'before' | 'after') => {
    await setAuditionMode(mode, txId);
    if (!useStudioStore.getState().isPlaying) {
      await togglePlay();
    }
  };

  const handleLoopPassage = async (txId: string) => {
    await loopTransactionRange(txId);
    await handleAuditionTx(txId, 'after');
  };

  return (
    <aside className="w-[376px] shrink-0 bg-studio-surface border-l border-studio-border flex flex-col min-h-0">
      {/* Tabs */}
      <div className="h-10 shrink-0 border-b border-studio-border grid grid-cols-3 text-xs font-medium bg-studio-bg/60">
        <button
          onClick={() => setRightPanelTab('chat')}
          className={`flex items-center justify-center gap-1.5 border-b-2 transition ${
            rightPanelTab === 'chat'
              ? 'border-violet-400 text-violet-300 bg-studio-surface'
              : 'border-transparent text-studio-muted hover:text-studio-text'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Co-Producer</span>
        </button>

        <button
          onClick={() => setRightPanelTab('changes')}
          className={`flex items-center justify-center gap-1.5 border-b-2 transition ${
            rightPanelTab === 'changes'
              ? 'border-amber-400 text-amber-300 bg-studio-surface'
              : 'border-transparent text-studio-muted hover:text-studio-text'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Changes</span>
          {pendingCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-studio-bg text-[10px] font-bold">
              {pendingCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setRightPanelTab('settings')}
          className={`flex items-center justify-center gap-1.5 border-b-2 transition ${
            rightPanelTab === 'settings'
              ? 'border-cyan-400 text-cyan-300 bg-studio-surface'
              : 'border-transparent text-studio-muted hover:text-studio-text'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>AI / MCP</span>
        </button>
      </div>

      {/* TAB 1: Co-Producer Chat */}
      {rightPanelTab === 'chat' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {messages.map((m) => {
              const linkedTx = m.transactionId
                ? history.find((h) => h.id === m.transactionId)
                : null;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-amber-500/20 border border-amber-500/40 text-amber-100 whitespace-pre-wrap'
                        : 'bg-studio-panel border border-studio-border text-studio-text'
                    }`}
                  >
                    {m.role === 'assistant' ? <MarkdownText content={m.content} /> : m.content}

                    {m.toolCalls && m.toolCalls.length > 0 && (
                      <details className="mt-2 pt-2 border-t border-studio-border/60 text-[10px] text-studio-muted">
                        <summary className="cursor-pointer font-mono hover:text-studio-text">
                          Tracktion Engine calls ({m.toolCalls.length})
                        </summary>
                        <ul className="mt-1 space-y-1 font-mono">
                          {m.toolCalls.map((tc, i) => (
                            <li key={i} className={tc.ok ? 'text-emerald-300/90' : 'text-rose-300'}>
                              • {tc.tool}: {tc.resultSummary}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>

                  {/* Inline Quick A/B & Keep/Revert Card inside Chat! */}
                  {linkedTx && (
                    <div className="w-[96%]">
                      <DiffCard
                        tx={linkedTx}
                        isActiveReview={activeReviewTxId === linkedTx.id}
                        auditionMode={auditionMode}
                        isPlaying={isPlaying}
                        onSelectReview={() => setActiveReviewTx(linkedTx.id)}
                        onAudition={(mode) => handleAuditionTx(linkedTx.id, mode)}
                        onLoopPassage={() => handleLoopPassage(linkedTx.id)}
                        onKeep={() => acceptTransaction(linkedTx.id)}
                        onRevert={() => revertTransaction(linkedTx.id)}
                        onInspectClip={(cid) => {
                          setActiveReviewTx(linkedTx.id);
                          selectClip(cid, true);
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}

            {agentBusy && (
              <div className="flex items-center gap-2 text-xs text-violet-300 bg-violet-500/10 border border-violet-500/30 rounded-xl px-3 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Editing Tracktion Engine session & rendering A/B preview...</span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick Musical Suggestions */}
          <div className="px-3 py-2 border-t border-studio-border/60 bg-studio-bg/40">
            <div className="flex items-center gap-1 text-[10px] text-studio-dim mb-1.5 font-medium">
              <Wand2 className="w-3 h-3 text-violet-400" />
              <span>Quick Studio Ideas</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {QUICK_PROMPTS.slice(0, 4).map((qp) => (
                <button
                  key={qp}
                  disabled={agentBusy}
                  onClick={() => sendAgentPrompt(qp)}
                  className="text-[10px] px-2 py-1 rounded-md bg-studio-panel hover:bg-studio-elevated border border-studio-border text-studio-muted hover:text-studio-text transition truncate max-w-full"
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>

          {/* Prompt Composer Input */}
          <form onSubmit={handleSubmit} className="p-3 border-t border-studio-border bg-studio-surface">
            <div className="flex items-center gap-2 bg-studio-bg border border-studio-border focus-within:border-violet-400 rounded-xl px-2.5 py-1.5 transition">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask AI to compose, edit MIDI/audio, mix..."
                disabled={agentBusy}
                className="flex-1 bg-transparent text-xs text-studio-text placeholder:text-studio-dim outline-none"
              />
              <button
                type="submit"
                disabled={agentBusy || !input.trim()}
                className="p-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-white transition"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: Change Review & Diff History */}
      {rightPanelTab === 'changes' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {history.length === 0 ? (
            <div className="text-center text-xs text-studio-muted py-12 px-4 space-y-2">
              <History className="w-7 h-7 mx-auto text-studio-dim" />
              <p>No recorded session changes yet.</p>
              <p className="text-[11px] text-studio-dim">
                Ask the Co-Producer to make an edit (or connect Claude Code / Codex via MCP) to see semantic diffs, passage A/B auditioning, and instant revert points here.
              </p>
            </div>
          ) : (
            history.map((tx) => (
              <DiffCard
                key={tx.id}
                tx={tx}
                isActiveReview={activeReviewTxId === tx.id}
                auditionMode={auditionMode}
                isPlaying={isPlaying}
                onSelectReview={() => setActiveReviewTx(tx.id)}
                onAudition={(mode) => handleAuditionTx(tx.id, mode)}
                onLoopPassage={() => handleLoopPassage(tx.id)}
                onKeep={() => acceptTransaction(tx.id)}
                onRevert={() => revertTransaction(tx.id)}
                onInspectClip={(cid) => {
                  setActiveReviewTx(tx.id);
                  selectClip(cid, true);
                }}
              />
            ))
          )}
        </div>
      )}

      {/* TAB 3: Provider & MCP Integration */}
      {rightPanelTab === 'settings' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
          <div className="rounded-xl bg-studio-panel border border-studio-border p-3 space-y-3">
            <div className="font-semibold text-studio-text">AI Co-Producer Backend</div>
            <p className="text-[11px] text-studio-muted leading-relaxed">
              Amartrack includes a zero-config music-theory Composer Agent out of the box, and also connects to Claude, OpenAI, Gemini, or local Ollama models with full Tracktion Engine tool calling.
            </p>

            <div className="space-y-1">
              <label className="text-[11px] text-studio-muted">Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as typeof provider)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-studio-bg border border-studio-border text-studio-text outline-none"
              >
                <option value="local">Built-in Music Composer (Zero-Config)</option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="openai">OpenAI</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai_compatible">OpenAI-Compatible (Ollama / vLLM)</option>
              </select>
            </div>

            {provider !== 'local' && (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] text-studio-muted">
                    API Key {providerConfig.hasApiKey ? '(Saved in memory)' : ''}
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-... or leave blank for Ollama"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-studio-bg border border-studio-border text-studio-text outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-studio-muted">Model ID (optional)</label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="e.g. claude-sonnet-4-20250514 / gpt-4o / gemini-2.5-flash"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-studio-bg border border-studio-border text-studio-text outline-none"
                  />
                </div>
                {provider === 'openai_compatible' && (
                  <div className="space-y-1">
                    <label className="text-[11px] text-studio-muted">Base URL</label>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:11434/v1"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-studio-bg border border-studio-border text-studio-text outline-none"
                    />
                  </div>
                )}
              </>
            )}

            <button
              onClick={() => updateProviderConfig({ provider, apiKey, model, baseUrl })}
              className="w-full py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-studio-bg font-semibold transition"
            >
              Save Agent Settings
            </button>
          </div>

          {/* MCP Server Connection Card */}
          <div className="rounded-xl bg-studio-panel border border-studio-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-studio-text flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-amber-400" />
                <span>External Agents (MCP)</span>
              </div>
              {mcpSnippet && (
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(mcpSnippet, null, 2));
                    setToast('Copied MCP config JSON', 'success');
                  }}
                  className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded bg-studio-bg border border-studio-border text-studio-muted hover:text-studio-text"
                >
                  <Copy className="w-3 h-3" /> Copy
                </button>
              )}
            </div>
            <p className="text-[11px] text-studio-muted leading-relaxed">
              Connect Claude Code, Cursor, Codex, or any MCP-compatible agent directly to this live Tracktion Engine session. Edits stream live into your DAW with full diff & undo review!
            </p>
            {mcpSnippet && (
              <pre className="p-2 rounded-lg bg-studio-bg border border-studio-border font-mono text-[10px] text-emerald-300 overflow-x-auto">
                {JSON.stringify(mcpSnippet, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
