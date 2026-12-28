import { useEffect, useState } from 'react';
import { Bot, Check, Info, X, AlertTriangle } from 'lucide-react';
import { SettingsSection, useStudioStore } from '../store/studioStore';
import { useSettings, DEFAULT_SETTINGS } from '../store/settingsStore';
import { THEMES } from '../theme/themes';
import { Button, cx, Kbd } from './kit/Button';
import { Modal } from './kit/Overlay';
import { Segmented, Switch } from './kit/Controls';

export function Toasts() {
  const toasts = useStudioStore((s) => s.toasts);
  const dismiss = useStudioStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-4 left-4 z-[90] flex w-[340px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pointer-events-auto flex animate-slide-up items-start gap-2.5 rounded-xl border bg-raised p-3 shadow-pop',
            t.kind === 'error' ? 'border-danger/40' : t.kind === 'agent' ? 'border-agent/40' : 'border-line-strong'
          )}
        >
          <div className={cx('mt-0.5', t.kind === 'error' ? 'text-danger' : t.kind === 'agent' ? 'text-agent' : t.kind === 'success' ? 'text-success' : 'text-subtle')}>
            {t.kind === 'error' ? <AlertTriangle size={14} /> : t.kind === 'agent' ? <Bot size={14} /> : t.kind === 'success' ? <Check size={14} /> : <Info size={14} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-5">{t.text}</div>
            {t.detail && <div className="text-xs leading-4 text-subtle">{t.detail}</div>}
            {t.action && (
              <button
                className="mt-1.5 text-xs font-semibold text-brand hover:underline"
                onClick={() => {
                  t.action?.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
          <button aria-label="Dismiss" className="text-faint hover:text-fg" onClick={() => dismiss(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function PromptDialogHost() {
  const p = useStudioStore((s) => s.prompt);
  const close = useStudioStore((s) => s.closePrompt);
  const [value, setValue] = useState('');
  useEffect(() => setValue(p?.initial ?? ''), [p]);
  return (
    <Modal open={!!p} onClose={close} title={p?.title} width={380}>
      <form
        className="space-y-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          p?.onSubmit(value);
          close();
        }}
      >
        <label className="block space-y-1.5">
          <span className="label">{p?.label}</span>
          <input autoFocus className="field w-full" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="accent" type="submit">
            {p?.confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'agent', label: 'Agent' },
  { id: 'editing', label: 'Editing' },
  { id: 'recording', label: 'Recording' },
  { id: 'shortcuts', label: 'Shortcuts' },
];

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line py-3 last:border-0">
      <div>
        <div className="text-sm font-medium">{title}</div>
        {hint && <div className="text-xs text-subtle">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['Space', 'Play / stop'],
  ['Home', 'Return to start'],
  ['L', 'Toggle loop'],
  ['Drag on a lane', 'Mark a spot for the agent'],
  ['R', 'Record a sample'],
  ['A / B', 'Audition before / after a change'],
  ['Esc', 'Clear mark or close review'],
  ['Del', 'Delete selected clip'],
  ['Ctrl D', 'Duplicate clip'],
  ['S', 'Split clip at playhead'],
  ['Ctrl Z / Ctrl Shift Z', 'Undo / redo'],
  ['Ctrl S', 'Save'],
  ['Ctrl B', 'Toggle agent rail'],
  ['Ctrl wheel', 'Zoom timeline'],
  ['Ctrl ,', 'Settings'],
];

export function SettingsModal() {
  const open = useStudioStore((s) => s.settingsOpen);
  const close = useStudioStore((s) => s.closeSettings);
  const section = useStudioStore((s) => s.settingsSection);
  const openSettings = useStudioStore((s) => s.openSettings);
  const st = useSettings();
  return (
    <Modal open={open} onClose={close} title="Settings" width={680}>
      <div className="flex h-[480px] max-h-[75vh]">
        <nav className="w-40 shrink-0 space-y-0.5 border-r border-line p-2">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => openSettings(s.id)}
              className={cx('block h-8 w-full rounded-md px-3 text-left text-sm', section === s.id ? 'bg-fg/[0.07] text-fg' : 'text-subtle hover:text-fg')}
            >
              {s.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-3">
          {section === 'appearance' && (
            <>
              
              <Row title="Appearance" hint="shadcn default theme">
                <Segmented
                  value={st.theme}
                  onChange={(v) => st.set('theme', v)}
                  options={THEMES.map((t) => ({ value: t.id, label: t.name, title: t.description }))}
                />
              </Row>
              <Row title="Track colours" hint="Harmonized keeps session colours in tune with the theme">
                <Segmented
                  value={st.trackColorMode}
                  onChange={(v) => st.set('trackColorMode', v)}
                  options={[
                    { value: 'harmonized', label: 'Harmonized' },
                    { value: 'session', label: 'Exact' },
                  ]}
                />
              </Row>
              <Row title="Density">
                <Segmented
                  value={st.density}
                  onChange={(v) => st.set('density', v)}
                  options={[
                    { value: 'comfortable', label: 'Comfortable' },
                    { value: 'compact', label: 'Compact' },
                  ]}
                />
              </Row>
            </>
          )}
          {section === 'agent' && (
            <>
              <p className="py-2 text-xs leading-[18px] text-subtle">
                Your agent (Codex, Claude Code, …) runs outside this window and works through the Amartrack CLI. Your cues reach it
                automatically with <code className="font-mono text-fg/80">cues</code>; its edits come back here for review.
              </p>
              <Row title="Engine URL" hint="Used in commands you copy for the agent">
                <input className="field w-56" value={st.engineUrl} onChange={(e) => st.set('engineUrl', e.target.value)} />
              </Row>
              <Row title="CLI command" hint="Prefix for copied commands">
                <input className="field w-56 font-mono" value={st.cliPrefix} onChange={(e) => st.set('cliPrefix', e.target.value)} />
              </Row>
              <Row title="Focus agent changes" hint="Jump to what the agent touched when a change lands">
                <Switch label="Focus agent changes" checked={st.agentFocus} onChange={(v) => st.set('agentFocus', v)} />
              </Row>
              <Row title="Switch playback to the new version" hint="While playing, hear the agent's change right away">
                <Switch label="Auto audition" checked={st.agentAutoAudition} onChange={(v) => st.set('agentAutoAudition', v)} />
              </Row>
              <Row title="Notifications">
                <Switch label="Agent notifications" checked={st.agentToasts} onChange={(v) => st.set('agentToasts', v)} />
              </Row>
            </>
          )}
          {section === 'recording' && (
            <>
              <p className="py-2 text-xs leading-[18px] text-subtle">
                Processing runs in your browser on the microphone signal before the take is saved. Turn it off for instruments or
                when you want the raw sound.
              </p>
              <Row title="Noise suppression" hint="Reduce steady background noise such as fans, hum and room hiss">
                <Switch label="Noise suppression" checked={st.recordNoiseSuppression} onChange={(v) => st.set('recordNoiseSuppression', v)} />
              </Row>
              <Row title="Echo cancellation" hint="Remove the studio's playback picked up by the mic when recording without headphones">
                <Switch label="Echo cancellation" checked={st.recordEchoCancellation} onChange={(v) => st.set('recordEchoCancellation', v)} />
              </Row>
              <Row title="Automatic gain" hint="Level the input volume automatically. Usually off for music">
                <Switch label="Automatic gain" checked={st.recordAutoGain} onChange={(v) => st.set('recordAutoGain', v)} />
              </Row>
            </>
          )}
          {section === 'editing' && (
            <>
              <Row title="Follow playhead">
                <Switch label="Follow playhead" checked={st.followPlayhead} onChange={(v) => st.set('followPlayhead', v)} />
              </Row>
              <Row title="Highlight agent changes" hint="Outline clips and bars the agent changed">
                <Switch label="Diff overlay" checked={st.showDiffOverlay} onChange={(v) => st.set('showDiffOverlay', v)} />
              </Row>
              <Row title="Reset all settings">
                <Button variant="outline" size="xs" onClick={() => st.reset()} disabled={JSON.stringify(DEFAULT_SETTINGS) === ''}>
                  Reset
                </Button>
              </Row>
            </>
          )}
          {section === 'shortcuts' && (
            <div className="py-1">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between border-b border-line py-2 text-sm last:border-0">
                  <span className="text-subtle">{v}</span>
                  <span className="flex gap-1">
                    {k.split(' / ').map((x) => (
                      <Kbd key={x}>{x}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
