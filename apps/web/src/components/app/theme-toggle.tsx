'use client';

import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';

type Theme = 'dark' | 'light';

function readTheme(): Theme {
  if (typeof document === 'undefined') {
    return 'dark';
  }
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' ? 'light' : 'dark';
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    setTheme(readTheme());
  }, []);

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      window.localStorage.setItem('fp-theme', next);
    } catch {
      // Tema é cosmético; falha de storage não bloqueia a UI.
    }
    setTheme(next);
  }

  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
      onClick={toggle}
      className="px-3"
    >
      {theme === 'dark' ? 'Claro' : 'Escuro'}
    </Button>
  );
}
