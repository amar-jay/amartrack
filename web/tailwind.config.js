/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0c0e12',
          surface: '#13161d',
          panel: '#181c25',
          elevated: '#1f2532',
          border: '#272e3e',
          borderLight: '#343e54',
          text: '#e8ecf4',
          muted: '#8b96ad',
          dim: '#5a647a',
          accent: '#f59e0b',
          accentSoft: '#fbbf24',
          cyan: '#22d3ee',
          emerald: '#10b981',
          rose: '#f43f5e',
          violet: '#a855f7',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
