import React from 'react';
import { Power, Plus, Trash2, Cpu } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { FX_TYPES } from '../types';

export const FxRackView: React.FC = () => {
  const {
    session,
    selectedTrackId,
    addPlugin,
    updatePlugin,
    removePlugin,
  } = useStudioStore();

  if (!session) return null;
  const track = session.tracks.find((t) => t.id === selectedTrackId) || session.tracks[0];
  if (!track) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-studio-muted">
        Add a track to inspect its Tracktion Engine instrument and insert FX chain.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-studio-bg">
      <div className="h-9 shrink-0 px-3 bg-studio-surface border-b border-studio-border flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <Cpu className="w-3.5 h-3.5 text-cyan-400" />
          <span className="font-semibold text-studio-text">{track.name}</span>
          <span className="text-studio-muted">Tracktion DSP Chain ({track.plugins.length} devices)</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-studio-muted">Insert FX:</span>
          {FX_TYPES.map((fx) => (
            <button
              key={fx.id}
              onClick={() => addPlugin(track.id, fx.id)}
              className="flex items-center gap-0.5 px-2 py-0.5 rounded bg-studio-panel hover:bg-studio-elevated border border-studio-border text-[11px] text-studio-text transition"
            >
              <Plus className="w-2.5 h-2.5 text-amber-400" />
              <span>{fx.label.split(' ')[0]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-x-auto p-3 flex gap-3 items-stretch">
        {track.plugins.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-xs text-studio-muted">
            No plugins on this track yet. Click an FX button above to insert a Tracktion Engine DSP device.
          </div>
        ) : (
          track.plugins.map((plugin) => (
            <div
              key={plugin.id}
              className={`w-64 shrink-0 rounded-xl border p-3 flex flex-col bg-studio-surface transition ${
                plugin.enabled ? 'border-studio-borderLight' : 'border-studio-border opacity-55'
              }`}
            >
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-studio-border">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    onClick={() => updatePlugin(track.id, plugin.id, { enabled: !plugin.enabled })}
                    title={plugin.enabled ? 'Bypass plugin' : 'Enable plugin'}
                    className={`p-1 rounded border transition ${
                      plugin.enabled
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-studio-panel border-studio-border text-studio-dim'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                  </button>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-studio-text truncate">{plugin.name}</div>
                    <div className="text-[9px] font-mono uppercase text-studio-dim">
                      {plugin.isInstrument ? 'Instrument' : 'Tracktion FX'}
                    </div>
                  </div>
                </div>

                {!plugin.isInstrument && (
                  <button
                    onClick={() => removePlugin(track.id, plugin.id)}
                    className="p-1 text-studio-dim hover:text-rose-400 transition"
                    title="Remove plugin"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {plugin.parameters.length === 0 ? (
                  <div className="text-[11px] text-studio-muted">
                    Multi-sample drum kit loaded via Tracktion SamplerPlugin.
                  </div>
                ) : (
                  plugin.parameters.slice(0, 10).map((param) => (
                    <div key={param.id} className="space-y-0.5">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-studio-muted truncate max-w-[130px]">{param.name}</span>
                        <span className="font-mono text-amber-300 truncate max-w-[85px]">
                          {param.label || param.value.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={param.min}
                        max={param.max}
                        step={(param.max - param.min) / 100 || 0.01}
                        value={param.value}
                        onChange={(e) =>
                          updatePlugin(track.id, plugin.id, {
                            parameters: { [param.id]: Number(e.target.value) },
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
