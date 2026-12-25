/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#09090D',
        surface: '#11111A',
        card: '#171722',
        primary: '#8B5CF6',
        primaryLight: '#A78BFA',
        ink: '#F5F5F7',
        muted: '#A1A1AA',
        line: '#292938',
        danger: '#F87171',
        ok: '#34D399',
        warn: '#FBBF24',
      },
      fontFamily: {
        sans: ['Inter', 'IBM Plex Sans Arabic', 'system-ui', 'sans-serif'],
        arabic: ['IBM Plex Sans Arabic', 'Inter', 'system-ui', 'sans-serif'],
      },
      borderRadius: { xl2: '18px' },
      boxShadow: {
        soft: '0 10px 30px -12px rgba(0,0,0,.7)',
        glow: '0 0 0 1px rgba(139,92,246,.35), 0 12px 40px -16px rgba(139,92,246,.45)',
      },
      transitionDuration: { 150: '150ms' },
    },
  },
  plugins: [],
};
