import React, { useEffect, useState } from 'react';
import { Sliders, Volume2 } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { audioPlayer } from '../audio/AudioPlayer';
import { INSTRUMENT_PRESETS } from '../types';
import { StudioSlider, VerticalFader } from './StudioSlider';

const DB_MARKS = ['+6', '0', '-6', '-12', '-24', '-48'];

export const MixerView: React.FC = () => {
  const {
    session,
    selectedTrackId,
    isPlaying,
    selectTrack,
    updateTrack,
    setMasterMix,
    setBottomTab,
  } = useStudioStore();

  const [volDrafts, setVolDrafts] = useState<Record<string, number>>({});
  const [panDrafts, setPanDrafts] = useState<Record<string, number>>({});
  const [masterVolDraft, setMasterVolDraft] = useState<number | null>(null);
  const [masterPanDraft, setMasterPanDraft] = useState<number | null>(null);
  const [meters, setMeters] = useState({ left: 0, right: 0, peakLeft: 0, peakRight: 0 });

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setMeters(audioPlayer.getMeterLevels());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!session) return null;

  const anySolo = session.tracks.some((t) => t.solo);
  const shownMasterVol = masterVolDraft ?? session.masterVolumeDb;
  const shownMasterPan = masterPanDraft ?? session.masterPan;

  return (
    <div className="h-full flex bg-studio-bg overflow-x-auto p-3 gap-2.5 select-none">
      {session.tracks.map((track) => {
        const selected = track.id === selectedTrackId;
        const fxList = track.plugins.filter((p) => !p.isInstrument);
        const shownVol = volDrafts[track.id] ?? track.volumeDb;
        const shownPan = panDrafts[track.id] ?? track.pan;
        const isAudible = !track.mute && (!anySolo || track.solo);
        const faderNorm = Math.max(0, Math.min(1, (shownVol + 48) / 54));
        const meterEnergy = isPlaying && isAudible ? Math.min(1, ((meters.left + meters.right) * 0.5) * (0.35 + faderNorm * 0.85)) : 0;

        return (
          <div
            key={track.id}
            onClick={() => selectTrack(track.id)}
            className={`w-40 shrink-0 rounded-xl border flex flex-col justify-between overflow-hidden transition cursor-pointer ${
              selected
                ? 'bg-studio-elevated border-amber-400/60 shadow-lg'
                : 'bg-studio-surface border-studio-border hover:border-studio-borderLight'
            }`}
          >
            {/* Track Color Accent Top Bar */}
            <div style={{ backgroundColor: track.color }} className="h-1 w-full shrink-0" />

            <div className="p-2.5 flex-1 flex flex-col justify-between gap-2 min-h-0">
              {/* Track Header + Preset + FX */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-studio-text truncate">{track.name}</span>
                  <span className="text-[9px] font-mono uppercase text-studio-dim shrink-0">
                    {track.type}
                  </span>
                </div>

                <select
                  value={track.instrumentPreset}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateTrack(track.id, { instrumentPreset: e.target.value })}
                  className="w-full px-1.5 py-1 rounded bg-studio-bg border border-studio-border text-[10px] text-studio-muted outline-none"
                >
                  {INSTRUMENT_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>

                <div className="flex flex-wrap gap-1 min-h-[20px]">
                  {fxList.length === 0 ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        selectTrack(track.id);
                        setBottomTab('fx_rack');
                      }}
                      className="text-[10px] text-studio-dim hover:text-amber-300 flex items-center gap-1"
                    >
                      <Sliders className="w-2.5 h-2.5" /> + Insert FX
                    </button>
                  ) : (
                    fxList.map((p) => (
                      <span
                        key={p.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectTrack(track.id);
                          setBottomTab('fx_rack');
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${
                          p.enabled
                            ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                            : 'bg-studio-panel border-studio-border text-studio-dim line-through'
                        }`}
                      >
                        {p.name}
                      </span>
                    ))
                  )}
                </div>
              </div>

              {/* Pan Control */}
              <div className="space-y-0.5 pt-1 border-t border-studio-border/60" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-between text-[9px] font-mono text-studio-muted">
                  <span>PAN</span>
                  <span>
                    {Math.abs(shownPan) < 0.03
                      ? 'C'
                      : shownPan < 0
                        ? `L${Math.round(Math.abs(shownPan) * 100)}`
                        : `R${Math.round(shownPan * 100)}`}
                  </span>
                </div>
                <StudioSlider
                  min={-1}
                  max={1}
                  step={0.05}
                  value={track.pan}
                  defaultValue={0}
                  onDraftChange={(v) => setPanDrafts((p) => ({ ...p, [track.id]: v }))}
                  onCommit={(v) => {
                    setPanDrafts((p) => {
                      const next = { ...p };
                      delete next[track.id];
                      return next;
                    });
                    updateTrack(track.id, { pan: v });
                  }}
                  title="Track Pan"
                />
              </div>

              {/* Vertical Studio Channel Fader + dB Scale + Activity Meter */}
              <div className="flex items-center justify-center gap-2 py-1" onClick={(e) => e.stopPropagation()}>
                <div className="flex flex-col justify-between h-[112px] text-[8px] font-mono text-studio-dim text-right w-5">
                  {DB_MARKS.map((m) => (
                    <span key={m}>{m}</span>
                  ))}
                </div>

                <VerticalFader
                  value={track.volumeDb}
                  min={-48}
                  max={6}
                  step={0.5}
                  defaultValue={0}
                  accentColor={track.color}
                  height={112}
                  title={`${track.name} Volume: ${shownVol.toFixed(1)} dB`}
                  onDraftChange={(v) => setVolDrafts((p) => ({ ...p, [track.id]: v }))}
                  onCommit={(v) => {
                    setVolDrafts((p) => {
                      const next = { ...p };
                      delete next[track.id];
                      return next;
                    });
                    updateTrack(track.id, { volumeDb: v });
                  }}
                />

                {/* Channel Activity Bar */}
                <div className="w-2 h-[112px] rounded-full bg-studio-bg border border-studio-border overflow-hidden flex flex-col justify-end">
                  <div
                    style={{
                      height: `${Math.round(meterEnergy * 100)}%`,
                      background:
                        meterEnergy > 0.85
                          ? '#f43f5e'
                          : meterEnergy > 0.65
                            ? '#f59e0b'
                            : '#10b981',
                    }}
                    className="w-full rounded-full transition-[height] duration-75"
                  />
                </div>
              </div>

              {/* Volume Readout + Mute / Solo */}
              <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
                <div className="text-center font-mono text-[10px] text-amber-300 bg-studio-bg border border-studio-border rounded py-0.5">
                  {shownVol > 0 ? `+${shownVol.toFixed(1)}` : shownVol.toFixed(1)} dB
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => updateTrack(track.id, { mute: !track.mute })}
                    className={`py-1 rounded text-[10px] font-bold border transition ${
                      track.mute
                        ? 'bg-rose-500 text-white border-rose-400'
                        : 'bg-studio-panel text-studio-muted border-studio-border hover:text-studio-text'
                    }`}
                  >
                    MUTE
                  </button>
                  <button
                    onClick={() => updateTrack(track.id, { solo: !track.solo })}
                    className={`py-1 rounded text-[10px] font-bold border transition ${
                      track.solo
                        ? 'bg-amber-400 text-studio-bg border-amber-300'
                        : 'bg-studio-panel text-studio-muted border-studio-border hover:text-studio-text'
                    }`}
                  >
                    SOLO
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {/* Master Bus Strip with Live Stereo Vertical VU Meters */}
      <div className="w-48 shrink-0 rounded-xl border border-amber-500/45 bg-gradient-to-b from-studio-elevated to-studio-surface overflow-hidden flex flex-col justify-between ml-auto shadow-xl">
        <div className="h-1 w-full bg-gradient-to-r from-amber-400 to-orange-500" />
        <div className="p-3 flex-1 flex flex-col justify-between gap-2">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-amber-400" />
            <div>
              <div className="text-xs font-bold text-amber-300">MASTER BUS</div>
              <div className="text-[10px] text-studio-muted">Tracktion Engine Out</div>
            </div>
          </div>

          <div className="space-y-0.5 pt-1 border-t border-studio-border/60">
            <div className="flex justify-between text-[9px] font-mono text-studio-muted">
              <span>BALANCE</span>
              <span className="text-studio-text">
                {Math.abs(shownMasterPan) < 0.03 ? 'CENTER' : shownMasterPan.toFixed(2)}
              </span>
            </div>
            <StudioSlider
              min={-1}
              max={1}
              step={0.05}
              value={session.masterPan}
              defaultValue={0}
              onDraftChange={(v) => setMasterPanDraft(v)}
              onCommit={(v) => {
                setMasterPanDraft(null);
                setMasterMix(session.masterVolumeDb, v);
              }}
              title="Master Stereo Balance"
            />
          </div>

          {/* Master Vertical Fader + Dual L/R Peak-Hold Stereo VU */}
          <div className="flex items-center justify-center gap-3 py-1">
            <div className="flex flex-col justify-between h-[126px] text-[8px] font-mono text-studio-dim text-right w-5">
              {DB_MARKS.map((m) => (
                <span key={m}>{m}</span>
              ))}
            </div>

            <VerticalFader
              value={session.masterVolumeDb}
              min={-36}
              max={6}
              step={0.5}
              defaultValue={0}
              accentColor="#f59e0b"
              height={126}
              title={`Master Gain: ${shownMasterVol.toFixed(1)} dB`}
              onDraftChange={(v) => setMasterVolDraft(v)}
              onCommit={(v) => {
                setMasterVolDraft(null);
                setMasterMix(v, session.masterPan);
              }}
            />

            <div className="flex items-end gap-1 h-[126px]" title="Master Stereo L/R Level">
              {[
                { val: meters.left, peak: meters.peakLeft },
                { val: meters.right, peak: meters.peakRight },
              ].map((ch, idx) => (
                <div
                  key={idx}
                  className="relative w-2.5 h-full rounded-full bg-studio-bg border border-studio-border overflow-hidden flex flex-col justify-end"
                >
                  <div
                    style={{
                      height: `${Math.round(ch.val * 100)}%`,
                      background:
                        ch.val > 0.88
                          ? 'linear-gradient(to top, #10b981, #f59e0b, #f43f5e)'
                          : ch.val > 0.65
                            ? 'linear-gradient(to top, #10b981, #f59e0b)'
                            : '#10b981',
                    }}
                    className="w-full rounded-full transition-[height] duration-75"
                  />
                  {ch.peak > 0.02 && (
                    <div
                      style={{ bottom: `${Math.min(97, Math.round(ch.peak * 100))}%` }}
                      className={`absolute left-0 right-0 h-[2px] ${
                        ch.peak > 0.88 ? 'bg-rose-400' : 'bg-amber-200'
                      }`}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="text-center font-mono text-xs font-semibold text-amber-300 bg-studio-bg border border-amber-500/30 rounded py-1">
            {shownMasterVol > 0 ? `+${shownMasterVol.toFixed(1)}` : shownMasterVol.toFixed(1)} dB
          </div>
        </div>
      </div>
    </div>
  );
};
