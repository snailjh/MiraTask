import { UI_PLACES, type UiPlaceKey, type UiScreenKey, wayTo } from '../../shared/uiWorld.ts';
import { t } from './i18n.ts';

/** How long a place blinks, unless it is pressed first. */
const SHOWN = 12_000;
/** How long the next place may take to come up after the one before is pressed: a menu opening, a window. */
const COMING = 5_000;

let stopShown: (() => void) | null = null;

const SVG = 'http://www.w3.org/2000/svg';

/**
 * An arrow at the place, so that it is found at once: below it pointing up where it is near the top of the screen, as
 * the top bar is, beside it pointing at it where it is in the strip down the middle or in a menu, so as not to cover
 * the next one there, and above it pointing down elsewhere. With it, for a moment, the rest of the screen is dimmed around the
 * place, as a light on it, so that the eye goes to it before reading. In the window it is in, where that is one over
 * the page, so that they are not under it; they follow the place as the page moves.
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
  const spot = document.createElement('div');
  spot.className = 'point-spot';
  spot.setAttribute('aria-hidden', 'true');
  spot.style.borderRadius = getComputedStyle(el).borderRadius;
  spot.addEventListener('animationend', () => spot.remove());
  (el.closest('dialog[open]') ?? document.body).append(spot, arrow);
  const isBeside = !!el.closest('.strip, .menu-panel, [role="menu"]');
  let frame = 0;
  const place = () => {
    const box = el.getBoundingClientRect();
    Object.assign(spot.style, { left: `${box.left - 6}px`, top: `${box.top - 6}px`, width: `${box.width + 12}px`, height: `${box.height + 12}px` });
    if (isBeside) {
      arrow.dataset.way = 'right';
      arrow.style.left = `${Math.max(box.left - 52, 4)}px`;
      arrow.style.top = `${box.top + box.height / 2 - 23}px`;
    } else {
      const isBelow = box.top < 120;
      arrow.dataset.way = isBelow ? 'up' : 'down';
      arrow.style.left = `${Math.min(Math.max(box.left + box.width / 2 - 19, 4), innerWidth - 42)}px`;
      arrow.style.top = `${isBelow ? box.bottom + 8 : box.top - 56}px`;
    }
    frame = requestAnimationFrame(place);
  };
  place();
  return () => {
    cancelAnimationFrame(frame);
    arrow.remove();
    spot.remove();
  };
}

/** A place's selector in the language of the screen: its aria-label values, which are Korean in the world, translated. */
export const inLanguage = (selector: string) => selector
  .replace('[aria-label^="확인하지 않은 알림"]', '[data-unread]')
  .replace(/(\[aria-label(?:\^)?=")([^"]+)("\])/g, (_all, before: string, label: string, after: string) => before + t(label).replace(/["\\]/g, '\\$&') + after);

/** The place as it is on the screen now, where it is shown. */
const found = (key: UiPlaceKey) =>
  [...document.querySelectorAll<HTMLElement>(inLanguage(UI_PLACES[key].at))].find((e) => e.getClientRects().length > 0) ?? null;

/**
 * Makes the place blink where what was asked is done, until it is pressed, a while has passed, or another is shown.
 * The way there is found on the map of the screen from `now`, what is in view: where it is inside a menu or a window
 * that is not open, or on a card not open, that blinks first, and pressed, the next on the way. Where it is on another
 * screen, gone to and not pressed to, as 작업 추가 from a board of documents, nothing blinks: that screen is said.
 * 'none' where nothing on the way is on the screen now.
 */
export function pointTo(key: UiPlaceKey, now: UiScreenKey): 'shown' | 'none' | { go: UiScreenKey } {
  stopShown?.();
  const { go, press: way } = wayTo(key, now);
  if (go) return { go };
  let step = way.length - 1;
  while (step >= 0 && !found(way[step])) step--;
  if (step < 0) return 'none';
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
  return 'shown';
}
