import type { KatexOptions } from 'katex';
import { useEffect, useState } from 'react';

// KaTeX is large and few bodies have a formula, so it is loaded when the first formula is drawn, not with the page.
// The math of the editor asks this module for `katex` (see vite.config.ts): a formula shows as it is written until
// KaTeX has come, a moment later, and is then drawn.

type Katex = typeof import('katex').default;
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

export const loadKatex = () => (loading ??= import('katex').then((m) => (katex = m.default)));

/** KaTeX once it has been loaded, and the page drawn again then. */
export function useKatex(): Katex | null {
  const [now, setNow] = useState(katex);
  useEffect(() => {
    if (!now) void loadKatex().then(setNow);
  }, []);
  return now;
}

/** Draws a formula into an element: at once when KaTeX is there, else when it comes. */
function render(latex: string, element: HTMLElement, options?: KatexOptions) {
  if (katex) return katex.render(latex, element, options);
  element.textContent = latex;
  void loadKatex().then((k) => {
    try {
      k.render(latex, element, options);
    } catch {
      element.textContent = latex; // as the editor shows a formula that cannot be drawn
    }
  });
}

export default { render };
