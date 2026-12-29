import type { HelpPlace } from '../../shared/types.ts';
import { missionTarget } from './tutorialLocale.ts';

/** Where each place that Help points to is on the screen, as the tutorial finds what to press: by its label. */
const TARGETS: Record<HelpPlace, string> = {
  boards: '.topbar .picker-name',
  account: '.top-end [aria-label="내 계정"]',
  boardMenu: '.strip [aria-label="보드 메뉴"]',
  addCard: '#add-card',
  notices: '.top-end .bell:is([aria-label="알림"], [aria-label^="확인하지 않은 알림"])',
  calendar: '.top-end [aria-label="내 일정"]',
  process: '.strip-tab[aria-label="프로세스"]',
  report: '.strip-tab[aria-label="주간 보고"]',
  search: '.top-end [aria-label="검색"]',
  team: '.top-end [aria-label="팀원"]',
  admin: '.top-end [aria-label^="관리"]',
  links: '.topbar .launcher',
};
/** How long a place blinks, unless it is pressed first. */
const SHOWN = 12_000;

let stopShown: (() => void) | null = null;

/**
 * Makes the place blink where what was asked begins, until it is pressed, a while has passed, or another is shown.
 * False where it is not on the screen now, as 작업 추가 away from a board.
 */
export function pointTo(place: HelpPlace): boolean {
  stopShown?.();
  const el = [...document.querySelectorAll<HTMLElement>(missionTarget(TARGETS[place]))].find((e) => e.getClientRects().length > 0);
  if (!el) return false;
  el.setAttribute('data-point', '');
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const stop = () => {
    el.removeAttribute('data-point');
    clearTimeout(timer);
    document.removeEventListener('pointerdown', pressed, true);
    if (stopShown === stop) stopShown = null;
  };
  const pressed = (e: PointerEvent) => { if (el.contains(e.target as Node)) stop(); };
  const timer = setTimeout(stop, SHOWN);
  document.addEventListener('pointerdown', pressed, true);
  stopShown = stop;
  return true;
}
