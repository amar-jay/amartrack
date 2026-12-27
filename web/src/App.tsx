import React, { useEffect } from 'react';
import { Piano, AudioWaveform, Sliders, Cpu, Loader2, RefreshCw } from 'lucide-react';
import { BottomDockTab, useStudioStore } from './store/studioStore';
import { TransportBar } from './components/TransportBar';
import { ArrangementView } from './components/ArrangementView';
import { PianoRoll } from './components/PianoRoll';
import { AudioClipEditor } from './components/AudioClipEditor';
import { MixerView } from './components/MixerView';
import { FxRackView } from './components/FxRackView';
import { AgentStudioPanel } from './components/AgentStudioPanel';

const DOCK_TABS: Array<{ id: BottomDockTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'piano_roll', label: 'Piano Roll', icon: Piano },
  { id: 'audio_editor', label: 'Audio Editor', icon: AudioWaveform },
  { id: 'mixer', label: 'Mixer Console', icon: Sliders },
  { id: 'fx_rack', label: 'Tracktion FX Rack', icon: Cpu },
];

export const App: React.FC = () => {
  const {
    session,
    loading,
    bottomTab,
    toast,
    init,
    setBottomTab,
    togglePlay,
    undo,
    redo,
  } = useStudioStore();

  useEffect(() => {
    init();
  }, [init]);

  // Global DAW Keyboard Shortcuts: Space (Play/Stop), Ctrl+Z (Undo), Ctrl+Shift+Z (Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, undo, redo]);

  if (loading) {
    return (
      <div className="h-screen w-screen bg-studio-bg flex flex-col items-center justify-center gap-3 text-studio-muted">
        <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
        <div className="text-sm font-medium text-studio-text">Booting Amartrack Tracktion Engine Studio...</div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="h-screen w-screen bg-studio-bg flex flex-col items-center justify-center gap-4 text-studio-muted p-6">
        <div className="text-lg font-bold text-studio-text">Tracktion Engine Backend Unavailable</div>
        <p className="text-xs text-center max-w-md">
          Start the studio backend with <code className="text-amber-300 font-mono">npm run dev</code> or{' '}
          <code className="text-amber-300 font-mono">npm start</code> and reconnect.
        </p>
        <button
          onClick={init}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 text-studio-bg text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-studio-bg text-studio-text overflow-hidden">
      {/* Top Studio Transport Bar */}
      <TransportBar />

      {/* Main Workspace: Left DAW Stack (Arrangement + Bottom Dock) | Right AI Co-Producer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Upper Half: Arrangement Timeline */}
          <div className="flex-[55] flex flex-col min-h-[210px] border-b border-studio-border">
            <ArrangementView />
          </div>

          {/* Lower Half: Studio Dock (Piano Roll / Audio Editor / Mixer / FX Rack) */}
          <div className="flex-[45] flex flex-col min-h-[220px] bg-studio-bg">
            <div className="h-9 shrink-0 bg-studio-surface border-b border-studio-border px-2 flex items-center gap-1">
              {DOCK_TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setBottomTab(id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-md text-xs font-medium border-b-2 transition ${
                    bottomTab === id
                      ? 'border-amber-400 text-amber-300 bg-studio-bg'
                      : 'border-transparent text-studio-muted hover:text-studio-text'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {bottomTab === 'piano_roll' && <PianoRoll />}
              {bottomTab === 'audio_editor' && <AudioClipEditor />}
              {bottomTab === 'mixer' && <MixerView />}
              {bottomTab === 'fx_rack' && <FxRackView />}
            </div>
          </div>
        </main>

        {/* Right Sidebar: Collaborative AI Co-Producer + Change Review */}
        <AgentStudioPanel />
      </div>

      {/* Studio Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 left-4 z-50 px-3.5 py-2 rounded-lg border shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-200'
              : toast.kind === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
                : 'bg-studio-elevated/95 border-studio-borderLight text-studio-text'
          }`}
        >
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
};

export default App;
