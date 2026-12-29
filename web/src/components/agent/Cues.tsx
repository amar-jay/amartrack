import { useEffect, useRef, useState } from 'react';
import { Bot, Check, Eye, MapPin, Mic, Square, Trash2, Waves, X } from 'lucide-react';
import { Cue, useStudioStore } from '../../store/studioStore';
import { barRangeLabel, timeAgo } from '../../lib/format';
import { Button, cx, IconButton } from '../kit/Button';
import { useSettings } from '../../store/settingsStore';
import { Segmented } from '../kit/Controls';

function cueWhere(cue: Pick<Cue, 'trackId' | 'startBeat' | 'endBeat'>, trackName: (id: string) => string | undefined, bpb: number) {
  const parts: string[] = [];
  parts.push(cue.trackId ? (trackName(cue.trackId) ?? 'Track no longer in session') : 'Whole song');
  if (cue.startBeat != null) parts.push(barRangeLabel(cue.startBeat, cue.endBeat ?? cue.startBeat + 1, bpb));
  return parts.join(' · ');
}

const STATUS: Record<Cue['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  open: { label: 'Waiting for agent', cls: 'text-faint', icon: <span className="h-1.5 w-1.5 rounded-full bg-faint" /> },
  seen: { label: 'Agent on it', cls: 'text-agent', icon: <Eye size={11} /> },
  done: { label: 'Done', cls: 'text-success', icon: <Check size={11} /> },
};

export function CueList() {
  const cues = useStudioStore((s) => s.cues);
  const session = useStudioStore((s) => s.session);
  const del = useStudioStore((s) => s.deleteCue);
  const seek = useStudioStore((s) => s.seek);
  const history = useStudioStore((s) => s.history);
  const focusReview = useStudioStore((s) => s.focusReview);
  const [filter, setFilter] = useState<'active' | 'done'>('active');
  const bpb = session?.timeSigNumerator ?? 4;
  const name = (id: string) => session?.tracks.find((t) => t.id === id)?.name;
  const rows = cues
    .filter((c) => (filter === 'done' ? c.status === 'done' : c.status !== 'done'))
    .slice()
    .reverse();

  return (
    <div className="p-3">
      <div className="mb-2 flex items-center justify-between">
        <Segmented
          size="xs"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'done', label: 'Done' },
          ]}
        />
      </div>
      {rows.length === 0 && (
        <div className="rounded-xl border border-dashed border-line p-4 text-xs leading-[18px] text-subtle">
          {filter === 'active' ? (
            <>
              <div className="mb-1 font-medium text-fg/90">Tell the agent what you hear</div>
              Drag across any track to mark a spot, then write what you want there. Record or drop a sample onto a track. Your agent
              picks cues up through the CLI and makes the changes.
            </>
          ) : (
            'Resolved cues appear here.'
          )}
        </div>
      )}
      <div className="space-y-2">
        {rows.map((c) => {
          const st = STATUS[c.status];
          return (
            <div key={c.id} className="group rounded-xl border border-line bg-raised p-3">
              <div className="flex items-start gap-2">
                <div className="mt-0.5 text-subtle">{c.kind === 'sample' ? <Waves size={13} /> : <MapPin size={13} />}</div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm leading-5 text-fg">{c.text}</div>
                  <button
                    className="mt-0.5 text-2xs text-faint hover:text-subtle"
                    onClick={() => c.startBeat != null && seek(c.startBeat)}
                    disabled={c.startBeat == null}
                  >
                    {cueWhere(c, name, bpb)}
                  </button>
                  {c.agentNote && <div className="mt-1.5 rounded-md bg-agent/10 px-2 py-1 text-xs text-agent">{c.agentNote}</div>}
                  {(c.transactionIds ?? []).length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(c.transactionIds ?? []).map((id) => {
                        const tx = history.find((h) => h.id === id);
                        return (
                          <button
                            key={id}
                            className={cx(
                              'flex max-w-full items-center gap-1 rounded-md border border-agent/30 px-1.5 py-0.5 text-2xs hover:bg-agent/10',
                              tx?.status === 'reverted' ? 'text-faint line-through' : 'text-agent'
                            )}
                            title={tx ? `Open “${tx.title}” to audition and keep or revert` : 'This change is no longer in the review history'}
                            disabled={!tx}
                            onClick={() => focusReview(id)}
                          >
                            <Bot size={10} className="shrink-0" />
                            <span className="truncate">{tx?.title ?? id}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className={cx('mt-1.5 flex items-center gap-1.5 text-2xs', st.cls)}>
                    {st.icon}
                    {st.label}
                    <span className="text-faint">· {timeAgo(c.createdAt)}</span>
                  </div>
                </div>
                <IconButton label="Delete cue" size="xs" className="opacity-0 group-hover:opacity-100" onClick={() => void del(c.id)}>
                  <Trash2 size={12} />
                </IconButton>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Floating composer that appears after marking a spot in the arrangement. */
// One-tap requests the musician can send with a mark. Vocal ones appear when the
// mark covers recorded audio; the agent still decides how to do it.
const VOCAL_PRESETS = [
  'Tune this take, keep it natural',
  'Tame the harsh S’s',
  'Put this in a shared vocal reverb',
  'Double it an octave up, quietly',
  'Delay throw on the last word',
];
const GENERAL_PRESETS = ['Build up into this', 'Strip it back here', 'Add a fill at the end', 'Make this hit harder'];

export function MarkComposer() {
  const mark = useStudioStore((s) => s.mark);
  const session = useStudioStore((s) => s.session);
  const setMark = useStudioStore((s) => s.setMark);
  const addCue = useStudioStore((s) => s.addCue);
  const setLoop = useStudioStore((s) => s.setLoop);
  const [text, setText] = useState('');
  const [whole, setWhole] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (mark) {
      setWhole(mark.trackId === null);
      setTimeout(() => input.current?.focus(), 0);
    } else setText('');
  }, [mark]);
  if (!mark || !session) return null;
  const bpb = session.timeSigNumerator;
  const track = session.tracks.find((t) => t.id === mark.trackId);
  // A single recorded clip under the mark is passed along so the agent gets its source region.
  const audioUnder = !whole && track
    ? track.clips.filter((c) => c.type === 'audio' && c.startBeat < mark.end && c.startBeat + c.lengthBeats > mark.start)
    : [];
  const presets = audioUnder.length ? [...VOCAL_PRESETS, ...GENERAL_PRESETS] : GENERAL_PRESETS;
  const submit = () => {
    if (!text.trim()) return;
    void addCue({
      text: text.trim(),
      kind: 'note',
      trackId: whole ? null : mark.trackId,
      ...(audioUnder.length === 1 ? { clipId: audioUnder[0].id } : {}),
      startBeat: mark.start,
      endBeat: mark.end,
    });
    setText('');
  };
  const usePreset = (p: string) => {
    setText((t) => (t.trim() ? `${t.trim()}. ${p}` : p));
    input.current?.focus();
  };
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-40 flex justify-center px-4">
      <div className="pointer-events-auto w-[460px] animate-slide-up rounded-2xl border border-line-strong bg-raised p-3 shadow-pop">
        <div className="mb-2 flex items-center gap-2 text-xs text-subtle">
          <MapPin size={13} className="text-brand" />
          <span className="font-medium text-fg">{whole || !track ? 'Whole song' : track.name}</span>
          <span>· {barRangeLabel(mark.start, mark.end, bpb)}</span>
          <div className="flex-1" />
          {track && (
            <button className="text-2xs text-faint hover:text-fg" onClick={() => setWhole((w) => !w)}>
              {whole ? `Only ${track.name}` : 'All tracks'}
            </button>
          )}
          <IconButton label="Cancel (Esc)" size="xs" onClick={() => setMark(null)}>
            <X size={13} />
          </IconButton>
        </div>
        <textarea
          ref={input}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
            if (e.key === 'Escape') setMark(null);
          }}
          placeholder="What should happen here? e.g. “drums drop out, bass carries it”"
          className="w-full resize-none rounded-lg border border-line bg-sunken px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-brand/60"
        />
        <div className="mt-1.5 flex flex-wrap gap-1">
          {presets.map((p) => (
            <button
              key={p}
              className="rounded-full border border-line px-2 py-0.5 text-2xs text-subtle hover:border-brand/50 hover:text-fg"
              onClick={() => usePreset(p)}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Button variant="ghost" size="xs" onClick={() => void setLoop(true, mark.start, mark.end)}>
            Loop it
          </Button>
          <div className="flex-1 text-2xs text-faint">Enter to send · the agent sees it automatically</div>
          <Button variant="accent" size="sm" disabled={!text.trim()} onClick={submit}>
            Add cue
          </Button>
        </div>
      </div>
    </div>
  );
}

function encodeWav(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels);
  const len = buf.length;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  out.setUint32(4, 36 + len * ch * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  w(36, 'data');
  out.setUint32(40, len * ch * 2, true);
  const data = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

/** Record a sample from the microphone, place it at the playhead or mark, and cue the agent. */
export function RecordButton() {
  const recording = useStudioStore((s) => s.recording);
  const setRecording = useStudioStore((s) => s.setRecording);
  const toast = useStudioStore((s) => s.toast);
  const rec = useRef<{ mr: MediaRecorder; chunks: Blob[]; stream: MediaStream; started: number } | null>(null);
  const [secs, setSecs] = useState(0);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSecs(Math.round((Date.now() - (rec.current?.started ?? Date.now())) / 1000)), 250);
    return () => clearInterval(t);
  }, [recording]);

  const start = async () => {
    try {
      const opts = useSettings.getState();
      const supported = navigator.mediaDevices.getSupportedConstraints();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: opts.recordNoiseSuppression,
          echoCancellation: opts.recordEchoCancellation,
          autoGainControl: opts.recordAutoGain,
          channelCount: { ideal: 2 },
        },
      });
      const applied = stream.getAudioTracks()[0]?.getSettings();
      if (opts.recordNoiseSuppression && (!supported.noiseSuppression || applied?.noiseSuppression === false)) {
        toast('Noise suppression unavailable', 'info', {
          detail: 'This browser or microphone does not support it, so the take is recorded unprocessed.',
        });
      }
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => void finish(chunks, stream);
      rec.current = { mr, chunks, stream, started: Date.now() };
      mr.start();
      setSecs(0);
      setRecording(true);
    } catch (err) {
      toast('Microphone unavailable', 'error', {
        detail: `${(err as Error).message}. Browsers allow recording only on localhost or HTTPS.`,
      });
    }
  };

  const finish = async (chunks: Blob[], stream: MediaStream) => {
    stream.getTracks().forEach((t) => t.stop());
    setRecording(false);
    const st = useStudioStore.getState();
    try {
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
      void ctx.close();
      const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
      const file = new File([encodeWav(decoded)], `Recording ${stamp}.wav`, { type: 'audio/wav' });
      const track = st.session?.tracks.find((t) => t.id === (st.mark?.trackId ?? st.selectedTrackId));
      const at = st.mark?.start ?? st.playheadBeat;
      const audioTrack = track?.type === 'audio' ? track.id : undefined;
      await st.uploadAudioFile(file, audioTrack, at);
      const placed = useStudioStore.getState().selectedClipId;
      await st.addCue({
        text: `New recording “${file.name.replace('.wav', '')}” (${decoded.duration.toFixed(1)}s). Fit it into the song.`,
        kind: 'sample',
        clipId: placed,
        trackId: useStudioStore.getState().selectedTrackId,
        startBeat: at,
        endBeat: at + (decoded.duration * (st.session?.tempo ?? 120)) / 60,
      });
    } catch (err) {
      toast('Recording failed', 'error', { detail: (err as Error).message });
    }
  };

  return recording ? (
    <button
      data-record
      onClick={() => rec.current?.mr.stop()}
      className="flex h-8 items-center gap-2 rounded-lg bg-danger px-3 text-sm font-semibold text-white shadow-[0_0_18px_-4px_rgb(var(--danger))]"
      title="Stop recording"
    >
      <Square size={11} fill="currentColor" />
      <span className="lcd">{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`}</span>
    </button>
  ) : (
    <button
      data-record
      onClick={() => void start()}
      className="flex h-8 items-center gap-2 rounded-lg border border-line px-3 text-sm text-fg/90 hover:border-danger/60 hover:text-danger"
      title="Record a sample at the playhead (or the marked spot)"
    >
      <Mic size={14} />
      Record
    </button>
  );
}
