import { useSyncExternalStore } from 'react';
import type { HelpSource, Role } from '../../shared/types.ts';
import type { UiPlaceKey, UiScreenKey } from '../../shared/uiWorld.ts';

/**
 * The conversation with Mira, in the chat, as the whole page has it, apart from the board in view: it stays while one
 * goes to a page she named, or another board, and asks on. It is kept in the browser for who had it.
 */
export interface HelpTurn {
  role: 'me' | 'ai';
  text: string;
  at: string;
  /** What an answer was about: how Mira Task is used, from the manual, or the work on a board, from its cards. */
  about?: 'use' | 'work';
  /** The board an answer about work is of, whose cards it names. */
  boardId?: number;
  /** The pages of the manual that an answer is from. */
  sources?: HelpSource[];
  /** Who does what it is about, where the one who asked does not. */
  onlyFor?: Role[];
  /** What the AI took the question to mean, where it named the thing otherwise than the manual. */
  understood?: string;
  /** The place on the screen where it is done was made to blink. */
  pointed?: boolean;
  /** Where that place is on a screen not in view, as 작업 추가 from a board of documents: the screen to go to, and it. */
  go?: { screen: UiScreenKey; place: UiPlaceKey };
}

/** Turns kept, of the conversation. */
const KEPT = 60;

let turns: HelpTurn[] = [];
let owner: number | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const keyOf = (userId: number) => `mira.help.${userId}`;

/** The conversation of this user: read from the browser the first time, then kept there as it goes. */
export function useHelpTurns(userId: number) {
  if (owner !== userId) {
    owner = userId;
    try { turns = JSON.parse(localStorage.getItem(keyOf(userId)) ?? '[]') as HelpTurn[]; } catch { turns = []; }
  }
  return useSyncExternalStore(subscribe, () => turns);
}

export function setHelpTurns(next: HelpTurn[] | ((now: HelpTurn[]) => HelpTurn[])) {
  turns = (typeof next === 'function' ? next(turns) : next).slice(-KEPT);
  if (owner !== null) {
    try { localStorage.setItem(keyOf(owner), JSON.stringify(turns)); } catch { /* full: it stays for this page only */ }
  }
  changed();
}
