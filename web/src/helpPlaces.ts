import { UI_PLACES, type UiPlaceKey } from '../../shared/uiWorld.ts';
import { t } from './i18n.ts';

/** How long a place blinks, unless it is pressed first. */
const SHOWN = 12_000;
/** How long the next place may take to come up after the one before is pressed: a menu opening, a window. */
const COMING = 5_000;

let stopShown: (() => void) | null = null;

const SVG = 'http://www.w3.org/2000/svg';

/**
 * An arrow at the place, so that it is found at once: below it pointing up where it is near the top of the screen, as
 * the top bar is, and above it pointing down elsewhere. In the window it is in, where that is one over the page, so
 * that it is not under it; it follows the place as the page moves.
 */
function arrowAt(el: HTMLElement) {
  const arrow = document.createElement('div');
  arrow.className = 'point-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M12 3v16M5 12l7 7 7-7');
  svg.append(path);
  arrow.append(svg);
  (el.closest('dialog[open]') ?? document.body).append(arrow);
  let frame = 0;
  const place = () => {
    const box = el.getBoundingClientRect();
    const isBelow = box.top < 120;
    const x = Math.min(Math.max(box.left + box.width / 2 - 14, 4), innerWidth - 32);
    arrow.dataset.way = isBelow ? 'up' : 'down';
    arrow.style.left = `${x}px`;
    arrow.style.top = `${isBelow ? box.bottom + 6 : box.top - 40}px`;
    frame = requestAnimationFrame(place);
  };
  place();
  return () => {
    cancelAnimationFrame(frame);
    arrow.remove();
  };
}

/** A place's selector in the language of the screen: its aria-label values, which are Korean in the world, translated. */
export const inLanguage = (selector: string) => selector
  .replace('[aria-label^="확인하지 않은 알림"]', '[data-unread]')
  .replace(/(\[aria-label(?:\^)?=")([^"]+)("\])/g, (_all, before: string, label: string, after: string) => before + t(label).replace(/["\\]/g, '\\$&') + after);

/** The place as it is on the screen now, where it is shown. */
const found = (key: UiPlaceKey) =>
  [...document.querySelectorAll<HTMLElement>(inLanguage(UI_PLACES[key].at))].find((e) => e.getClientRects().length > 0) ?? null;

/** The places pressed on the way to this one, the first first, and it last. */
const wayTo = (key: UiPlaceKey) => {
  const way: UiPlaceKey[] = [];
  for (let at: UiPlaceKey | undefined = key; at; at = UI_PLACES[at].within as UiPlaceKey | undefined) way.unshift(at);
  return way;
};

/**
 * Makes the place blink where what was asked is done, until it is pressed, a while has passed, or another is shown.
 * Where it is inside a menu or a window that is not open, that blinks first, and pressed, the next on the way.
 * False where nothing on the way is on the screen now, as 작업 추가 away from a board.
 */
export function pointTo(key: UiPlaceKey): boolean {
  stopShown?.();
  const way = wayTo(key);
  let step = way.length - 1;
  while (step >= 0 && !found(way[step])) step--;
  if (step < 0) return false;
  let undo = () => {};
  const stop = () => {
    undo();
    if (stopShown === stop) stopShown = null;
  };
  const show = (at: number, el: HTMLElement) => {
    el.setAttribute('data-point', '');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const unarrow = arrowAt(el);
    const pressed = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) return;
      undo();
      if (at < way.length - 1) next(at + 1);
      else stop();
    };
    const timer = setTimeout(stop, SHOWN);
    document.addEventListener('pointerdown', pressed, true);
    undo = () => {
      el.removeAttribute('data-point');
      unarrow();
      clearTimeout(timer);
      document.removeEventListener('pointerdown', pressed, true);
    };
  };
  // The next on the way, once it is there: a menu opens on the click after the press, a window a while later.
  const next = (at: number) => {
    const since = Date.now();
    const look = setInterval(() => {
      const el = found(way[at]);
      if (el) {
        clearInterval(look);
        show(at, el);
      } else if (Date.now() - since > COMING) stop();
    }, 100);
    undo = () => clearInterval(look);
  };
  show(step, found(way[step])!);
  stopShown = stop;
  return true;
}
