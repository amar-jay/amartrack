import React from 'react';
import { Sliders, Volume2 } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { INSTRUMENT_PRESETS } from '../types';

export const MixerView: React.FC = () => {
  const {
    session,
    selectedTrackId,
    selectTrack,
    updateTrack,
    setMasterMix,
    setBottomTab,
  } = useStudioStore();

  if (!session) return null;

  return (
    <div className="h-full flex bg-studio-bg overflow-x-auto p-3 gap-2.5 select-none">
      {session.tracks.map((track) => {
        const selected = track.id === selectedTrackId;
        const fxList = track.plugins.filter((p) => !p.isInstrument);

        return (
          <div
            key={track.id}
            onClick={() => selectTrack(track.id)}
            className={`w-40 shrink-0 rounded-xl border p-2.5 flex flex-col justify-between transition cursor-pointer ${
              selected
                ? 'bg-studio-elevated border-amber-400/60 shadow-lg'
                : 'bg-studio-surface border-studio-border hover:border-studio-borderLight'
            }`}
          >
            {/* Track Header */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span style={{ backgroundColor: track.color }} className="w-2.5 h-2.5 rounded-full shrink-0" />
                <span className="text-xs font-semibold text-studio-text truncate">{track.name}</span>
              </div>

              {/* Preset Dropdown */}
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

              {/* FX Pills */}
              <div className="flex flex-wrap gap-1 min-h-[22px]">
                {fxList.length === 0 ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      selectTrack(track.id);
                      setBottomTab('fx_rack');
                    }}
                    className="text-[10px] text-studio-dim hover:text-amber-300 flex items-center gap-1"
                  >
                    <Sliders className="w-2.5 h-2.5" /> + Add FX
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

            {/* Pan + Volume Fader */}
            <div className="space-y-2.5 pt-2 border-t border-studio-border/60" onClick={(e) => e.stopPropagation()}>
              <div className="space-y-0.5">
                <div className="flex justify-between text-[10px] font-mono text-studio-muted">
                  <span>PAN</span>
                  <span>
                    {Math.abs(track.pan) < 0.03
                      ? 'C'
                      : track.pan < 0
                        ? `L${Math.round(Math.abs(track.pan) * 100)}`
                        : `R${Math.round(track.pan * 100)}`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={track.pan}
                  onChange={(e) => updateTrack(track.id, { pan: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex justify-between text-[10px] font-mono">
                  <span className="text-studio-muted">VOL</span>
                  <span className="text-amber-300">{track.volumeDb.toFixed(1)} dB</span>
                </div>
                <input
                  type="range"
                  min={-48}
                  max={6}
                  step={0.5}
                  value={track.volumeDb}
                  onChange={(e) => updateTrack(track.id, { volumeDb: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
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
        );
      })}

      {/* Master Bus Strip */}
      <div className="w-44 shrink-0 rounded-xl border border-amber-500/40 bg-gradient-to-b from-studio-elevated to-studio-surface p-3 flex flex-col justify-between ml-auto">
        <div className="flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-amber-400" />
          <div>
            <div className="text-xs font-bold text-amber-300">MASTER BUS</div>
            <div className="text-[10px] text-studio-muted">Tracktion Engine Out</div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-mono">
              <span className="text-studio-muted">MASTER GAIN</span>
              <span className="text-amber-300">{session.masterVolumeDb.toFixed(1)} dB</span>
            </div>
            <input
              type="range"
              min={-36}
              max={6}
              step={0.5}
              value={session.masterVolumeDb}
              onChange={(e) => setMasterMix(Number(e.target.value), session.masterPan)}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-mono">
              <span className="text-studio-muted">BALANCE</span>
              <span className="text-studio-text">
                {Math.abs(session.masterPan) < 0.03 ? 'CENTER' : session.masterPan.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={session.masterPan}
              onChange={(e) => setMasterMix(session.masterVolumeDb, Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
