import { useSyncExternalStore, type MouseEvent } from 'react';

const KEEP_FOCUS = 'keep-focus';
/** Sent to the window when a link leads to the page that is already open. */
export const SAME_PAGE = 'mira:same-page';

function subscribe(cb: () => void) {
  const onChange = (e: PopStateEvent) => {
    // Fields save on blur, and removing them from the page would not trigger it.
    if (e.state !== KEEP_FOCUS) (document.activeElement as HTMLElement | null)?.blur();
    cb();
  };
  addEventListener('popstate', onChange);
  return () => removeEventListener('popstate', onChange);
}

export function navigate(path: string, { replace = false, keepFocus = false } = {}) {
  if (path === location.pathname) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  dispatchEvent(new PopStateEvent('popstate', { state: keepFocus ? KEEP_FOCUS : null }));
}

/** What pressing a link does, also when it leads to where one is. */
export function follow(path: string) {
  if (path === location.pathname) dispatchEvent(new Event(SAME_PAGE));
  else navigate(path);
}

/** Props for a link inside the app. Opening it in a new tab still works. */
export const linkTo = (path: string, then?: () => void) => ({
  href: path,
  onClick: (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    follow(path);
    then?.();
  },
});

export { cardPath } from '../../shared/paths.ts';

/** What the right side shows instead of the summary or a card. */
export type Side = 'guide' | 'process' | 'given' | 'report';
/** What the right side shows about the open card instead of the card itself. */
export type CardPage = 'versions' | 'assignees';

export type Route =
  | { page: 'home' }
  | { page: 'calendar' }
  | { page: 'invite'; token: string }
  /** `fromId` is the board of the open card, when that is another one. */
  | { page: 'board'; boardId: number; fromId: number | null; cardNumber: number | null; cardPage: CardPage | null; side: Side | null }
  | { page: 'templates'; processId: number | null };

export function useRoute(): Route {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  if (path === '/calendar') return { page: 'calendar' };
  const invite = path.match(/^\/invite\/([\w-]+)$/);
  if (invite) return { page: 'invite', token: invite[1] };
  // `ask` was a page about the card that is no more: such a link opens the card.
  const board = path.match(/^\/b\/(\d+)(?:\/(?:(\d+)-)?(\d+|guide|process|given|report)(?:\/(versions|assignees|ask))?)?$/);
  if (board) {
    const side = /^[a-z]/.test(board[3] ?? '') ? (board[3] as Side) : null;
    return { page: 'board', boardId: Number(board[1]), fromId: Number(board[2]) || null, cardNumber: Number(board[3]) || null, cardPage: board[4] && board[4] !== 'ask' ? (board[4] as CardPage) : null, side };
  }
  const template = path.match(/^\/templates(?:\/(\d+))?$/);
  if (template) return { page: 'templates', processId: Number(template[1]) || null };
  return { page: 'home' };
}
