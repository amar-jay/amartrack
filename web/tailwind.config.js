/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: token('bg'),
        sunken: token('sunken'),
        surface: token('surface'),
        raised: token('raised'),
        overlay: token('overlay'),
        line: token('line'),
        'line-strong': token('line-strong'),
        fg: token('fg'),
        muted: token('muted'),
        faint: token('faint'),
        accent: token('accent'),
        'accent-2': token('accent-2'),
        'on-accent': token('on-accent'),
        agent: token('agent'),
        danger: token('danger'),
        success: token('success'),
        warn: token('warn'),
        add: token('diff-add'),
        del: token('diff-del'),
        mod: token('diff-mod'),
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        '2xs': ['10px', '14px'],
        xs: ['11px', '16px'],
        sm: ['12px', '18px'],
        base: ['13px', '20px'],
      },
      boxShadow: {
        panel: '0 1px 0 rgb(var(--fg) / 0.03) inset, 0 12px 32px -12px rgb(0 0 0 / 0.55)',
        pop: '0 0 0 1px rgb(var(--line-strong) / 0.9), 0 18px 48px -12px rgb(0 0 0 / 0.6)',
        glow: '0 0 0 1px rgb(var(--accent) / 0.55), 0 0 18px -2px rgb(var(--accent) / 0.45)',
        'agent-glow': '0 0 0 1px rgb(var(--agent) / 0.7), 0 0 16px -2px rgb(var(--agent) / 0.5)',
      },
      keyframes: {
        ember: {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.45', transform: 'scale(0.82)' },
        },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        shimmer: {
          from: { backgroundPosition: '200% 0' },
          to: { backgroundPosition: '-200% 0' },
        },
      },
      animation: {
        ember: 'ember 1.4s ease-in-out infinite',
        'slide-up': 'slide-up 160ms ease-out',
        'fade-in': 'fade-in 120ms ease-out',
        shimmer: 'shimmer 2.2s linear infinite',
      },
    },
  },
  plugins: [],
};
