export type ThemeId = 'system' | 'light' | 'dark';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  description: string;
}

export const THEMES: ThemeInfo[] = [
  { id: 'system', name: 'System', description: 'Follow your operating system.' },
  { id: 'light', name: 'Light', description: 'shadcn default light.' },
  { id: 'dark', name: 'Dark', description: 'shadcn default dark.' },
];

export function isDark(id: ThemeId): boolean {
  return id === 'dark' || (id === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/** Track colours stay muted so the neutral theme carries the interface. */
export function trackTone(id: ThemeId) {
  return isDark(id) ? { s: 32, l: 62 } : { s: 38, l: 50 };
}

export function applyTheme(id: ThemeId): void {
  document.documentElement.classList.toggle('dark', isDark(id));
}

if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    try {
      const saved = JSON.parse(localStorage.getItem('amartrack.settings') || '{}');
      applyTheme((saved?.state?.theme as ThemeId) || 'dark');
    } catch {
      applyTheme('dark');
    }
  });
}
