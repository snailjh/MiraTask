// The MIRA face from LiveNote (mira.js). The expression follows the work, the prop follows the command.
import ring from './mira-face.png';
import './mira.css';

export type Expression = 'idle' | 'attentive' | 'thinking' | 'open' | 'happy' | 'conflict';

const svg = (paths: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

const diagram = svg('<g class="p-diag"><circle cx="5" cy="6" r="2.4"/><circle cx="19" cy="6" r="2.4"/><circle cx="12" cy="18.5" r="2.4"/><path class="wire" d="M7.4 6h9.2"/><path class="wire b" d="M6.2 8.2l4.6 8"/></g>');
const chart = svg('<g class="p-chart"><path d="M3.5 20.5h17"/><rect class="bar fill" x="5" y="10" width="3.2" height="9.5" rx=".8"/><rect class="bar b fill" x="10.4" y="6" width="3.2" height="13.5" rx=".8"/><rect class="bar c fill" x="15.8" y="12" width="3.2" height="7.5" rx=".8"/></g>');
const pie = svg('<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M15 3.9A8.5 8.5 0 0 1 20.1 9H15z"/>');

/** Line drawings by menu key. They double as the menu icons. */
export const PROPS: Record<string, string> = {
  text: svg('<g class="p-pen"><path d="M5 19l2.5-.6L18 7.9a1.8 1.8 0 0 0-2.5-2.5L5 15.9z"/><path d="M14 7.4l2.6 2.6"/></g>'),
  check: svg('<g class="p-check"><rect x="4" y="4" width="16" height="16" rx="3"/><path class="tick" d="M8 12.2l3 3 5.2-6"/></g>'),
  deep: svg('<g class="p-deep"><circle class="bub fill" cx="5" cy="19" r="1.6"/><circle class="bub b fill" cx="9.5" cy="14" r="2.3"/><circle class="bub c fill" cx="16" cy="7.5" r="3.6"/></g>'),
  replace: svg('<path d="M4 9.5h13M13.5 6L17 9.5 13.5 13M20 15.5H7M10.5 12L7 15.5l3.5 3.5"/>'),
  append: svg('<path d="M12 5v14M5 12h14"/>'),
  // Mira Task's own: a board, as in the mark of the product.
  board: svg('<g class="p-board"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M8.5 9v6.5M12 9v4M15.5 9v1.8"/></g>'),
  diagram,
  chart,
  'chart-bar': chart,
  'chart-line': svg('<path d="M3.5 20.5h17"/><path d="M4.5 16l4.5-5 3.5 3 6.5-7.5"/><circle class="fill" cx="19" cy="6.5" r="1.4"/>'),
  'chart-pie': pie,
  'diagram-flowchart': diagram,
  'diagram-sequenceDiagram': svg('<path d="M6 3.5v17M18 3.5v17"/><path d="M6 8h12M15.5 5.5L18 8l-2.5 2.5M18 15H6M8.5 12.5L6 15l2.5 2.5"/>'),
  'diagram-mindmap': svg('<circle cx="12" cy="12" r="2.6"/><path d="M9.6 11L5.5 6.5M14.4 11l4.1-4.5M9.6 13l-4.1 4.5M14.4 13l4.1 4.5"/><circle class="fill" cx="4.8" cy="5.8" r="1.4"/><circle class="fill" cx="19.2" cy="5.8" r="1.4"/><circle class="fill" cx="4.8" cy="18.2" r="1.4"/><circle class="fill" cx="19.2" cy="18.2" r="1.4"/>'),
  'diagram-stateDiagram-v2': svg('<path d="M19 9a7.5 7.5 0 0 0-13.5-2M5 15a7.5 7.5 0 0 0 13.5 2"/><path d="M5 3.5V7h3.5M19 20.5V17h-3.5"/>'),
  'diagram-timeline': svg('<path d="M3.5 12h17"/><circle class="fill" cx="6.5" cy="12" r="1.8"/><circle class="fill" cx="12" cy="12" r="1.8"/><circle class="fill" cx="17.5" cy="12" r="1.8"/><path d="M6.5 8V5.5M12 16v2.5M17.5 8V5.5"/>'),
  'diagram-erDiagram': svg('<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>'),
  'diagram-classDiagram': svg('<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16M4 14.5h16M7.5 11.8h6M7.5 17.3h4"/>'),
  'diagram-gantt': svg('<path d="M3.5 4v16.5"/><rect class="fill" x="5.5" y="5.5" width="8" height="3" rx="1"/><rect class="fill" x="9.5" y="10.5" width="9" height="3" rx="1"/><rect class="fill" x="7" y="15.5" width="6" height="3" rx="1"/>'),
  'diagram-pie': pie,
  'diagram-quadrantChart': svg('<path d="M12 3.5v17M3.5 12h17"/><circle class="fill" cx="16.5" cy="7.5" r="1.5"/><circle class="fill" cx="7.5" cy="16" r="1.5"/><circle class="fill" cx="16" cy="16.5" r="1.5"/>'),
};
const SCRIBBLE = svg('<g class="p-scribble"><path class="line" d="M2 21c2-2 3 1 5-1s3 1 5-1 3 1 5-1"/><g class="nib"><path d="M9 17l2-.5 9-9a1.6 1.6 0 0 0-2.3-2.3l-9 9z"/><path d="M16.2 6.6l2.3 2.3"/></g></g>');

// From the speech bubble of LiveNote's questions. They float above the head while it is thinking.
const ASK = '<svg viewBox="8.6 5.8 6.8 9.6" aria-hidden="true"><path d="M10.2 9a1.9 1.9 0 1 1 2.6 1.8c-.6.3-.8.6-.8 1.2"/><circle cx="12" cy="13.7" r=".9"/></svg>';

export interface FaceState {
  expression: Expression;
  /** A key of PROPS, such as "text" or "chart-line". */
  prop?: string;
  deep?: boolean;
}

export function miraFace(state: FaceState): HTMLElement {
  const face = document.createElement('span');
  face.className = 'mira-face';
  face.setAttribute('aria-hidden', 'true');
  face.innerHTML = '<img alt=""><span class="mira-eye l"><i></i></span><span class="mira-eye r"><i></i></span><span class="mira-prop"></span><span class="mira-asks">' + ASK.repeat(3) + '</span>';
  face.querySelector('img')!.src = ring;
  setMira(face, state);
  return face;
}

export function setMira(face: HTMLElement, { expression, prop = 'text', deep = false }: FaceState) {
  const picture = expression === 'open' && prop === 'text' ? 'scribble' : prop;
  const holder = face.querySelector<HTMLElement>('.mira-prop')!;
  if (face.dataset.prop !== picture) {
    face.dataset.prop = picture; // redrawing would restart the animation
    holder.innerHTML = picture === 'scribble' ? SCRIBBLE : PROPS[picture];
  }
  // The prop moves only while working, and stays in hand when done.
  const working = expression === 'attentive' || expression === 'thinking' || expression === 'open';
  holder.hidden = expression === 'idle' || expression === 'conflict';
  face.dataset.x = expression;
  face.dataset.kind = prop.split('-')[0];
  face.dataset.deep = String(deep);
  face.classList.toggle('working', working);
}
