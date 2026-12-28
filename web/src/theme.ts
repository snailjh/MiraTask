import { getSetting, onSettingsChange, setSetting } from './settings.ts';

export type Theme = 'auto' | 'light' | 'dark';
/** The colors of the app: its own, or those of the company's brand. */
export type Palette = 'basic' | 'brand';

// index.html reads them from the browser too, so that a page does not flash in the other colors while it loads.
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export const getTheme = (): Theme => getSetting('theme');
export const getPalette = (): Palette => getSetting('palette');
export const isDark = () => (getTheme() === 'auto' ? system.matches : getTheme() === 'dark');

/** Calls back when the colors change, by choice or with the system. */
export const onThemeChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function apply() {
  const { dataset } = document.documentElement;
  const [theme, palette] = [isDark() ? 'dark' : 'light', getPalette()];
  if (dataset.theme === theme && dataset.palette === palette) return;
  dataset.theme = theme;
  dataset.palette = palette;
  listeners.forEach((l) => l());
}

export const setPalette = (palette: Palette) => setSetting('palette', palette);
export const setTheme = (theme: Theme) => setSetting('theme', theme);

apply();
system.addEventListener('change', apply);
onSettingsChange(apply); // chosen here, in another tab, or on another computer
