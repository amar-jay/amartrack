import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyTheme, ThemeId } from '../theme/themes';

export type TrackColorMode = 'harmonized' | 'session';
export type Density = 'comfortable' | 'compact';

export interface SettingsState {
  theme: ThemeId;
  trackColorMode: TrackColorMode;
  density: Density;
  followPlayhead: boolean;
  showDiffOverlay: boolean;
  snapBeats: number;
  pixelsPerBeat: number;
  /** Agent behaviour */
  agentFocus: boolean;
  agentAutoAudition: boolean;
  agentToasts: boolean;
  /** Recording: browser-side processing of the microphone signal. */
  recordNoiseSuppression: boolean;
  recordEchoCancellation: boolean;
  recordAutoGain: boolean;
  engineUrl: string;
  cliPrefix: string;
  /** Layout */
  railOpen: boolean;
  railWidth: number;
  dockOpen: boolean;
  dockHeight: number;

  set: <K extends keyof SettingsData>(key: K, value: SettingsData[K]) => void;
  reset: () => void;
}

type SettingsData = Omit<SettingsState, 'set' | 'reset'>;

export const DEFAULT_SETTINGS: SettingsData = {
  theme: 'dark',
  trackColorMode: 'harmonized',
  density: 'comfortable',
  followPlayhead: true,
  showDiffOverlay: true,
  snapBeats: 0.25,
  pixelsPerBeat: 40,
  agentFocus: true,
  agentAutoAudition: false,
  agentToasts: true,
  recordNoiseSuppression: true,
  recordEchoCancellation: false,
  recordAutoGain: false,
  engineUrl: 'http://127.0.0.1:48080',
  cliPrefix: 'npm run --silent cli --',
  railOpen: true,
  railWidth: 340,
  dockOpen: true,
  dockHeight: 320,
};

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (key, value) => {
        if (key === 'theme') applyTheme(value as ThemeId);
        set({ [key]: value } as Partial<SettingsState>);
      },
      reset: () => {
        applyTheme(DEFAULT_SETTINGS.theme);
        set({ ...DEFAULT_SETTINGS });
      },
    }),
    {
      name: 'amartrack.settings',
      version: 1,
      onRehydrateStorage: () => (state) => {
        if (state) applyTheme(state.theme);
      },
    }
  )
);

export function laneHeight(density: Density): number {
  return density === 'compact' ? 52 : 72;
}
