import { useSyncExternalStore } from 'react';

/** What AIs called in comments have written so far, by card and by agent. Comes from the server as it is written. */
/** `commentId`: the comment that now holds the whole answer, once it is written. */
export interface Draft {
  text: string;
  commentId?: number;
}
type Drafts = Record<number, Record<number, Draft>>;
let drafts: Drafts = {};
const listeners = new Set<() => void>();
const NONE: Record<number, Draft> = {};

export function setDraft(cardId: number, agentId: number, text: string | null, commentId?: number) {
  const { [agentId]: _, ...rest } = drafts[cardId] ?? {};
  drafts = { ...drafts, [cardId]: text === null ? rest : { ...rest, [agentId]: { text, commentId } } };
  listeners.forEach((l) => l());
}

/** The drafts on one card, by agent. */
export const useDrafts = (cardId: number) =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => drafts[cardId] ?? NONE,
  );
