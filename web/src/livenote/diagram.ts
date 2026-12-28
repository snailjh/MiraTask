// Mermaid diagrams, adapted from LiveNote (render.js). The library is large, so it loads on first use.

import { isDark } from '../theme.ts';

type Mermaid = (typeof import('mermaid'))['default'];

let library: Promise<Mermaid> | null = null;
let nextId = 1;
const drawn = new Map<string, Promise<string>>();

async function load(dark: boolean): Promise<Mermaid> {
  library ??= import('mermaid').then(
    (m) => m.default,
    (e) => {
      library = null; // offline just now; try again next time
      throw e;
    },
  );
  const mermaid = await library;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'neutral',
    fontFamily: "'Pretendard Variable', Pretendard, -apple-system, sans-serif",
    // Mermaid 12 lays out with ELK unless told otherwise, which is 1.4 MB more to load and slower to work out.
    layout: 'dagre',
    gantt: { useWidth: 560, axisFormat: '%m/%d', leftPadding: 70 }, // about as wide as a card
  });
  return mermaid;
}

async function draw(source: string, dark: boolean): Promise<string> {
  const mermaid = await load(dark);
  // Models sometimes slip in a line with nothing but an HTML tag.
  const code = source.split('\n').filter((l) => !/^\s*<\/?[a-z][^>]*>\s*$/i.test(l)).join('\n');
  await mermaid.parse(code); // throws when the code is not valid
  const id = `diagram-${nextId++}`;
  try {
    return (await mermaid.render(id, code)).svg;
  } finally {
    document.getElementById(`d${id}`)?.remove(); // left behind when drawing fails
  }
}

/**
 * Loads Mermaid and what flow charts need while the page has nothing else to do, so that the first diagram does not
 * wait for them. The files stay in the browser's cache until the next release.
 */
export function prepareDiagrams() {
  const later = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 2000));
  later(() => void drawDiagram('flowchart TD\n  a --> b').catch(() => {}));
}

/** Draws Mermaid code as SVG, in the colors of the page unless told otherwise. Rejects with the reason when that is not possible. */
export function drawDiagram(source: string, dark = isDark()): Promise<string> {
  const key = `${dark} ${source}`;
  let svg = drawn.get(key);
  if (!svg) {
    svg = draw(source, dark);
    svg.catch(() => drawn.delete(key));
    drawn.set(key, svg);
  }
  return svg;
}

/** How much larger than itself a diagram is shown at least, when it does not fit the window that way it scrolls. */
const ZOOM = 1.25;

/** Shows a diagram as large as the window, and larger than on the card: at least a quarter larger than it is drawn. */
export function openViewer(svg: SVGSVGElement) {
  const dialog = document.createElement('dialog');
  dialog.className = 'diagram-viewer';
  dialog.setAttribute('aria-label', '다이어그램 크게 보기');
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute('style');
  dialog.append(copy);
  const { width, height } = svg.viewBox.baseVal ?? {};
  if (width && height) {
    const fit = Math.min((innerWidth * 0.94 - 48) / width, (innerHeight * 0.92 - 48) / height);
    const scale = Math.max(fit, ZOOM);
    copy.setAttribute('width', String(Math.round(width * scale)));
    copy.setAttribute('height', String(Math.round(height * scale)));
  }
  dialog.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (e) => e.stopPropagation()); // Esc closes only this
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
