import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    screens: {
      mobile: '360px',
      tablet: '768px',
      laptop: '1024px',
      desktop: '1280px',
    },
    extend: {
      colors: {
        bg: 'var(--bg)',
        bg2: 'var(--bg2)',
        surface: 'var(--surface)',
        surface2: 'var(--surface2)',
        surface3: 'var(--surface3)',
        border: 'var(--border)',
        border2: 'var(--border2)',
        text: 'var(--text)',
        text2: 'var(--text2)',
        text3: 'var(--text3)',
        emerald: 'var(--emerald)',
        indigo: 'var(--indigo)',
        amber: 'var(--amber)',
        red: 'var(--red)',
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        brand: 'var(--shadow)',
      },
      minWidth: {
        touch: '40px',
      },
      minHeight: {
        touch: '40px',
      },
    },
  },
  plugins: [],
};

export default config;
