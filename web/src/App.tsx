import { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { useStudioStore } from './store/studioStore';
import { useSettings } from './store/settingsStore';
import { TopBar, NewSessionModal, EmberMark } from './components/TopBar';
import { Arrangement } from './components/arrangement/Arrangement';
import { AgentRail } from './components/agent/AgentRail';
import { ReviewBar } from './components/agent/ReviewBar';
import { MarkComposer } from './components/agent/Cues';
import { LockBanner } from './components/agent/LockBanner';
import { RevertDialog } from './components/agent/RevertDialog';
import { PromptDialogHost, SettingsModal, Toasts } from './components/Shell';
import { ContextMenu } from './components/kit/Overlay';

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const s = useStudioStore.getState();
      const settings = useSettings.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        void (e.shiftKey ? s.redo() : s.undo());
      } else if (mod && k === 'y') {
        e.preventDefault();
        void s.redo();
      } else if (mod && k === 's') {
        e.preventDefault();
        void s.saveSession();
      } else if (mod && k === 'b') {
        e.preventDefault();
        settings.set('railOpen', !settings.railOpen);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        s.openSettings();
      } else if (mod && k === 'd') {
        e.preventDefault();
        if (s.selectedClipId) void s.duplicateClip(s.selectedClipId);
      } else if (mod) {
        return;
      } else if (e.code === 'Space') {
        e.preventDefault();
        void s.togglePlay();
      } else if (e.key === 'Home') {
        s.returnToStart();
      } else if (k === 'l') {
        void s.toggleLoop();
      } else if (k === 'r') {
        document.querySelector<HTMLButtonElement>('[data-record]')?.click();
      } else if ((k === 'a' || k === 'b') && s.reviewTxId) {
        const mode = k === 'a' ? 'before' : 'after';
        void (s.auditionMode === mode ? s.setAuditionMode('live') : s.auditionTransaction(s.reviewTxId, mode));
      } else if (k === 's' && s.selectedClipId) {
        void s.splitClip(s.selectedClipId);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedClipId) {
        e.preventDefault();
        void s.deleteClip(s.selectedClipId);
      } else if (e.key === 'Escape') {
        if (s.mark) s.setMark(null);
        else if (s.reviewTxId) s.focusReview(null);
        else s.selectClip(null);
      } else if (e.key === '=' || e.key === '+') {
        settings.set('pixelsPerBeat', Math.min(160, settings.pixelsPerBeat * 1.2));
      } else if (e.key === '-') {
        settings.set('pixelsPerBeat', Math.max(6, settings.pixelsPerBeat / 1.2));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export default function App() {
  const init = useStudioStore((s) => s.init);
  const loading = useStudioStore((s) => s.loading);
  const session = useStudioStore((s) => s.session);
  const menu = useStudioStore((s) => s.contextMenu);
  const closeMenu = useStudioStore((s) => s.closeContextMenu);
  const railOpen = useSettings((s) => s.railOpen);
  useShortcuts();

  useEffect(() => {
    void init();
  }, [init]);

  if (loading && !session) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-subtle">
        <EmberMark size={40} />
        <div className="flex items-center gap-2 text-sm">
          <Loader2 size={14} className="animate-spin" /> Connecting to the Tracktion engine…
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <main className="relative flex min-w-0 flex-1 flex-col">
          <Arrangement />
          <LockBanner />
          <MarkComposer />
          <ReviewBar />
        </main>
        {railOpen && <AgentRail />}
      </div>
      <Toasts />
      <ContextMenu menu={menu} onClose={closeMenu} />
      <PromptDialogHost />
      <RevertDialog />
      <SettingsModal />
      <NewSessionModal />
    </div>
  );
}
