import { useCallback, useState } from 'react';
import { recall, remember } from './store.ts';

export type Theme = 'light' | 'dark' | 'system';
const dark = matchMedia('(prefers-color-scheme: dark)');

function current(): Theme {
  const v = recall('theme');
  return v === 'light' || v === 'dark' ? v : 'system';
}
function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme === 'dark' || (theme === 'system' && dark.matches) ? 'dark' : 'light';
}
dark.addEventListener('change', () => apply(current()));

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, set] = useState(current);
  return [
    theme,
    useCallback((t: Theme) => {
      remember('theme', t === 'system' ? null : t);
      apply(t);
      set(t);
    }, []),
  ];
}
