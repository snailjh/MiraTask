import type { BoardDetail, BoardItem, Card, CardNote, Given, Notice, User } from './types.ts';
import { daysUnstarted, daysUntil, isWaiting, stageOf, unfinishedBefore } from './format.ts';
import { cardPath } from './paths.ts';
import { cardLine, cardSays, commentLine, dueText, people, type People, stageText } from './aiText.ts';

const SOON = 7; // days
export const SHOWN = 6;
const READ = 8; // cards whose content the AI reads; more would not fit a small model
const START = '시작할 차례인 단계';
const DUE = '마감 임박';
export const NOBODY = '담당자 미지정';
export const GIVEN = '내가 맡긴 일';
const GIVEN_READ = 4; // of those, also for the AI

/** What a group of cards, or the place of some, is marked with on the page. */
export type Mark = 'nobody' | 'start' | 'due' | 'high' | 'doing' | 'other' | 'given';

interface Group {
  name: string;
  mark: Mark;
  cards: Card[];
}

/** What needs attention on a board. Each card is in the first group that fits. */
function group(data: BoardDetail): Group[] {
  const { cards, columns } = data;
  const left = new Set(cards.filter((c) => stageOf(columns, c.columnId) !== 'done'));
  const take = (name: string, mark: Mark, fits: (c: Card) => boolean, compare: (a: Card, b: Card) => number): Group => {
    const found = [...left].filter(fits).sort(compare);
    found.forEach((c) => left.delete(c));
    return { name, mark, cards: found };
  };
  const latest = (a: Card, b: Card) => b.updatedAt.localeCompare(a.updatedAt);
  const urgent = (a: Card, b: Card) => Number(b.priority === 'urgent') - Number(a.priority === 'urgent');
  const unstarted = (c: Card) => daysUnstarted(c, data);
  const waits = (c: Card) => Number(isWaiting(c, data));
  return [
    take(NOBODY, 'nobody', (c) => c.assigneeId === null, (a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || urgent(a, b) || latest(a, b)),
    take(START, 'start', (c) => unstarted(c) !== null, (a, b) => unstarted(b)! - unstarted(a)!),
    take(DUE, 'due', (c) => !!c.dueDate && daysUntil(c.dueDate) <= SOON, (a, b) => a.dueDate!.localeCompare(b.dueDate!) || urgent(a, b)),
    take('우선순위 높은 일', 'high', (c) => c.priority === 'urgent' || c.priority === 'high', (a, b) => urgent(a, b) || latest(a, b)),
    take('최근 진행 중인 일', 'doing', (c) => stageOf(columns, c.columnId) === 'doing', latest),
    take('그 밖의 할 일', 'other', () => true, (a, b) => waits(a) - waits(b) || (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || latest(a, b)),
  ];
}

/** A card in words, for the AI, with the gist of what is written in it. */
function describe(card: Pick<Card, 'id' | 'number' | 'title' | 'dueDate' | 'doneDate' | 'priority' | 'process'>, isDone: boolean, waitsFor: { number: number; title: string }[], more: (string | false | null)[], notes: CardNote[], p: People): string {
  const late = isDone && card.dueDate && card.doneDate ? daysUntil(card.doneDate) - daysUntil(card.dueDate) : 0;
  const note = notes.find((n) => n.id === card.id);
  const facts = [
    cardSays.name(card),
    cardSays.step(card),
    ...more,
    waitsFor.length > 0 && `아직 시작 못 함, 먼저 끝나야 하는 앞 단계: ${waitsFor.map((c) => `#${c.number} ${c.title}`).join(', ')}`,
    late > 0 && `마감보다 ${late}일 늦게 끝남`,
    !isDone && card.process?.isCritical && '늦어지면 전체 일정이 늦어지는 단계',
    !isDone && !!card.process?.slack && `일반 작업, 여유 ${card.process.slack}일(그만큼 늦어져도 전체 일정은 그대로)`,
    !isDone && dueText(card.dueDate, false),
    cardSays.priority(card),
  ];
  return [
    cardLine(...facts),
    ...(note?.body ? [`  본문: ${note.body}`] : []),
    ...(note?.comments.map((m) => `  댓글 ${commentLine(p, m)}`) ?? []),
  ].join('\n');
}

const SAID = { comment: '댓글에서 언급함', body: '본문에서 언급함', assigned: '담당자로 지정함', reply: '요청에 답글을 남김', ready: '앞 단계를 끝냄' };

/** The board that a card is from, where cards of several boards are summed up. */
export interface Place {
  id: number;
  name: string;
  isProcess?: boolean;
  isPersonal?: boolean;
  /** Instead of the one for its kind. */
  mark?: Mark;
}

/**
 * What the summary of a board is about: what was said to the user, the cards that need attention in groups, and what
 * the user has left to others. `toRead` are the cards whose content the AI is to read.
 */
export function planOverview(data: BoardDetail, boards: BoardItem[], notices: Notice[], me: User) {
  const { columns } = data;
  const { board, cards } = data;
  // Someone's own board is about what they do, wherever it is, and about all that others want from them.
  const isPersonal = !!boards.find((b) => b.id === board.id)?.isPersonal;
  // What the user is not done with, even when its card has been opened. That it is the turn of a step is not something
  // that was said: the steps themselves tell it.
  const asked = notices.filter((n) => !n.isDone && n.kind !== 'ready' && (isPersonal || n.boardId === board.id));
  // Not about the subtasks that others do on the cards from other boards.
  // What the user has left to others has a page of its own, and the AI tells of it here. Steps whose turn has not come say nothing yet.
  const given = (data.given ?? []).filter((c) => c.assigneeId !== null).toSorted((a, b) => Number(a.from.waitsFor.length > 0) - Number(b.from.waitsFor.length > 0));
  const isGiven = (c: { id: number }) => given.some((g) => g.id === c.id);
  const groups = group({ ...data, cards: cards.filter((c) => (!c.from || c.assigneeId === me.id) && !isGiven(c)) });
  // And what the user has written on other boards without saying who does it.
  const unowned = (data.given ?? []).filter((c) => c.assigneeId === null);
  groups[0].cards.push(...unowned);
  /** The board that a card is from, where that needs saying. */
  const placeOf = (c: { id: number; assigneeId: number | null; from?: Card['from'] }): Place | undefined =>
    isPersonal && groups[0].cards.some((n) => n.id === c.id) ? { id: -2, name: NOBODY, mark: 'nobody' } : isGiven(c) ? { id: -1, name: GIVEN, mark: 'given' } : isPersonal ? (c.from ? { id: c.from.boardId, name: c.from.boardName, isProcess: c.from.isProcess } : { id: board.id, name: board.name, isPersonal }) : undefined;
  const columnsFor = (c: Card | Given) => ('columns' in c ? c.columns : columns);
  const unstartedOf = (c: Card | Given) => daysUnstarted(c, { cards, columns: columnsFor(c) });
  const toRead = [...groups.flatMap((g) => g.cards.slice(0, SHOWN)).slice(0, READ - (given.length && 2)), ...given.slice(0, GIVEN_READ)];
  return { data, boards, me, isPersonal, asked, given, isGiven, groups, unowned, placeOf, columnsFor, unstartedOf, toRead };
}
export type OverviewPlan = ReturnType<typeof planOverview>;

/** What the AI is given to sum up, and the cards that it may name, with where they are. */
export function overviewFacts(plan: OverviewPlan, notes: CardNote[], users: User[]) {
  const { data, boards, me, isPersonal, asked, given, isGiven, groups, unowned, placeOf, columnsFor, unstartedOf } = plan;
  const { board, cards } = data;
  const p = people(users);
  const nameOf = p.name;
  const tell = (c: Card | Given) =>
    describe(
      c,
      stageOf(columnsFor(c), c.columnId) === 'done',
      unfinishedBefore(c, data),
      [
        (isGiven(c) || c.assigneeId === null) && cardSays.board(c),
        stageText(columnsFor(c), c.columnId),
        unstartedOf(c) !== null && `지금 시작할 차례인데 아직 시작 안 함${unstartedOf(c) ? `, 시작 예정일 ${unstartedOf(c)}일 지남` : ''}`,
        c.startDate && stageOf(columnsFor(c), c.columnId) !== 'todo' && cardSays.started(c.startDate),
        c.assigneeId === null ? '담당자 미지정, 맡을 사람을 정해야 함' : (!isPersonal || isGiven(c)) && `담당 ${nameOf(c.assigneeId)}`,
        cardSays.checklist(c),
      ],
      notes,
      p,
    );
  // A card that someone has said something about is told of there, with what was said, and not once more below.
  // What the agent said is the AI's own answer, not something someone said to the user.
  const said = asked.filter((n) => !p.isAI(n.actorId)).slice(0, 5);
  const saidOf = [...new Map(said.map((n) => [n.cardId, n])).values()].map((n) => ({ n, card: data.given?.find((c) => c.id === n.cardId) ?? cards.find((c) => c.id === n.cardId) }));
  const isSaid = (c: Card) => said.some((n) => n.cardId === c.id);
  const told = groups.flatMap((g) => g.cards.slice(0, SHOWN)).filter((c) => !isSaid(c));
  const toldGiven = given.slice(0, GIVEN_READ).filter((c) => !isSaid(c));
  // Under the names of their boards when there are several, and otherwise under what makes them urgent.
  const sections: [string, Card[], number][] = isPersonal
    ? [...new Map(told.map((c) => [placeOf(c)!.id, placeOf(c)!.name]))].map(([id, name]) => {
        const here = told.filter((c) => placeOf(c)!.id === id);
        return [name, here, here.length];
      })
    : groups.map((g): [string, Card[], number] => [g.name === DUE ? '마감이 지났거나 가까운 일' : g.name, g.cards.slice(0, SHOWN).filter((c) => !isSaid(c)), g.cards.filter((c) => !isSaid(c)).length]).filter(([, found]) => found.length);
  if (toldGiven.length) sections.push([`${GIVEN}, 다른 사람이 하는 중`, toldGiven, toldGiven.length]);
  const facts = [
    ...(said.length ? [`【커뮤니케이션: ${me.name}에게 온 말】`] : []),
    ...saidOf.flatMap(({ n, card }) => [
      card ? tell(card) : `- #${n.cardNumber} ${n.cardTitle}`,
      ...said.filter((m) => m.cardId === n.cardId).map((m) => `  ${nameOf(m.actorId)}님이 ${SAID[m.kind]}${m.text && `: ${m.text}`}`),
    ]),
    ...sections.flatMap(([name, found, count]) => [`【${name}: ${count}개】`, ...found.map(tell)]),
  ].join('\n');
  // The text is also about the cards of the requests, which may belong to someone else. In the order in which the AI reads them.
  const inOrder = [...saidOf.flatMap(({ card }) => card ?? []), ...sections.flatMap(([, found]) => found)];
  const known = [
    ...[...new Set([...inOrder, ...unowned, ...given, ...cards.filter((c) => !isGiven(c))])].map((c) => ({ id: c.id, number: c.number, title: c.title, path: cardPath(board.id, c.number, c.from?.boardId), hasAssignee: c.assigneeId !== null, place: placeOf(c) })),
    ...(isPersonal ? asked : [])
      .filter((n, i, all) => !cards.some((c) => c.id === n.cardId) && !isGiven({ id: n.cardId }) && all.findIndex((m) => m.cardId === n.cardId) === i)
      .map((n) => ({ id: n.cardId, number: n.cardNumber, title: n.cardTitle, path: cardPath(board.id, n.cardNumber, n.boardId), hasAssignee: false, place: { id: n.boardId, name: n.boardName, isProcess: boards.find((b) => b.id === n.boardId)?.isProcess } })),
  ];
  return { facts, known };
}
