/**
 * Who may do what with a card. Whether someone sees it is a matter of its board; what they may do with it, of who it
 * is given to. A card belongs to its assignee, and to the assignee of the card it is part of. One without an assignee
 * belongs to no one: it waits for someone to be given it.
 */
export type CardAct =
  /** Look at it, and talk about it in comments. */
  | 'see'
  /** Change what it says and where it is: the title, the body, dates, labels, column, files, subtasks. */
  | 'work'
  /** Give it to someone. */
  | 'assign'
  /** Delete it, take it to another board, or put it under another card. */
  | 'remove';

export interface Held {
  assigneeId: number | null;
  createdBy: number | null;
}

/**
 * `parent` is the card it is part of. `onOthersBoard`: it is on the own board of someone else. `rules`: the user is a
 * 슈퍼관리자, who may do anything with a card that is not on the own board of someone else.
 */
export function may(act: CardAct, card: Held, parent: Held | null | undefined, me: number, onOthersBoard: boolean, rules = false): boolean {
  if (rules && !onOthersBoard) return true;
  const leads = !!parent && parent.assigneeId === me;
  const works = card.assigneeId === me || leads;
  switch (act) {
    case 'see':
      return true;
    case 'work':
      return works;
    case 'assign':
      return works || card.createdBy === me;
    case 'remove':
      // What was given to someone on another's board stays on that board.
      return leads || card.createdBy === me || (card.assigneeId === me && !onOthersBoard);
  }
}

/**
 * On a board of documents a page belongs to everyone who works on the board: anyone writes it. Only who made it, who
 * runs the board, and the 슈퍼관리자 delete it or take it away. Nobody is given a page.
 */
export function mayOnPage(act: CardAct, card: Pick<Held, 'createdBy'>, me: number, ownsBoard: boolean, rules = false): boolean {
  if (act === 'see' || act === 'work') return true;
  if (act === 'assign') return false;
  return rules || ownsBoard || card.createdBy === me;
}

/** Why someone may not. */
export function refusal(act: CardAct, card: Held, onOthersBoard: boolean): string {
  if (act === 'work') return card.assigneeId === null ? '담당자가 없는 카드입니다. 먼저 담당자를 정해 주세요.' : '담당자만 할 수 있습니다.';
  if (act === 'assign') return '담당자나 만든 사람만 담당자를 바꿀 수 있습니다.';
  return onOthersBoard ? '다른 사람의 개인 보드에서는 할 수 없는 일입니다.' : '담당자나 만든 사람만 할 수 있습니다.';
}

export type Rights = Record<Exclude<CardAct, 'see'>, boolean>;

/** What who only looks at a board, as 보기 전용, may do with its cards: nothing but see them and comment. */
export const NO_RIGHTS: Rights = { work: false, assign: false, remove: false };

/** All that someone may do with a card, which is among `cards` with the card it is part of. `rules` as `may` says. */
export function rightsOf(card: Held & { parentId: number | null }, cards: (Held & { id: number })[], me: number, onOthersBoard: boolean, rules = false): Rights {
  const parent = card.parentId === null ? null : cards.find((c) => c.id === card.parentId);
  const can = (act: CardAct) => may(act, card, parent, me, onOthersBoard, rules);
  return { work: can('work'), assign: can('assign'), remove: can('remove') };
}

/** What someone who works on a board of documents may do with a page there. */
export const pageRightsOf = (card: Pick<Held, 'createdBy'>, me: number, ownsBoard: boolean, rules = false): Rights => ({
  work: true,
  assign: false,
  remove: mayOnPage('remove', card, me, ownsBoard, rules),
});
