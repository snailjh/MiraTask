import { cardLine, cardSays, cut, dueText, flat, linesThatFit, people, roomAfter, share, stageText, todayLine } from './aiText.ts';
import { utcDay } from './dates.ts';
import { stageOf, today } from './format.ts';
import type { Stream } from './summary.ts';
import { clean } from './summaryText.ts';
import type { BoardDetail, Card, Column, Given, User } from './types.ts';

/** The weekly report: the work of this week and the next, and how the AI puts it in two lines. */

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => utcDay(Date.parse(day) + n * DAY);
/** The Monday of the week of a day. Weeks start on Monday, as at work. */
export const mondayOf = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
/** Like 12/14. */
export const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
const weekday = (day: string) => '일월화수목금토'[new Date(day).getUTCDay()];

export interface Week {
  name: string;
  /** Monday and Sunday. */
  from: string;
  to: string;
}

export interface Row {
  card: Card;
  /** Done before it was due, or still to be done when it was. */
  isLate: boolean;
  subtasks: { done: number; total: number } | null;
}

/** The columns a card is in: those of its own board when it was given to someone on another. */
export const columnsOf = (card: Card, columns: Column[]): Column[] => (card as Partial<Given>).columns ?? columns;

/** The two weeks of a report, from the Monday of this one. */
export const weeksFrom = (monday: string): Week[] => [
  { name: '이번 주 할 일', from: monday, to: addDays(monday, 6) },
  { name: '다음 주 할 일', from: addDays(monday, 7), to: addDays(monday, 13) },
];

/** The working days of a week, like 12/7(월) – 12/11(금). */
export const range = (w: Week) => `${short(w.from)}(${weekday(w.from)}) – ${short(addDays(w.from, 4))}(${weekday(addDays(w.from, 4))})`;

/** What the report says of a card without an end: it is this week's work until someone plans it. */
export const UNPLANNED = '미정';

/** When a card is planned, like 12/7 – 12/13, or 12/7 – 미정 and 미정 while it has no end. */
export function period(c: Card): string {
  if (!c.dueDate) return c.startDate ? `${short(c.startDate)} – ${UNPLANNED}` : UNPLANNED;
  const start = c.startDate ?? c.dueDate;
  return start === c.dueDate ? short(start) : `${short(start)} – ${short(c.dueDate)}`;
}

/**
 * The work of a week: what was planned in it or done in it, and in this week also what is late and what is not done and
 * has no end yet, to be planned. `mine`: only of who reads.
 */
export function rowsOf(data: Pick<BoardDetail, 'cards' | 'columns'>, week: Week, isThisWeek: boolean, mine: User | null): Row[] {
  const { cards, columns } = data;
  const stage = (c: Card) => stageOf(columnsOf(c, columns), c.columnId);
  const late = (c: Card) => !!c.dueDate && c.dueDate < (stage(c) === 'done' ? (c.doneDate ?? c.dueDate) : today());
  const isIn = (c: Card) => {
    if (stage(c) === 'done') return !!c.doneDate && c.doneDate >= week.from && c.doneDate <= week.to;
    const due = c.dueDate;
    // Without an end it is planned in no week: this week's all the same, as 미정, so that nobody's work goes missing.
    if (!due) return isThisWeek;
    const start = c.startDate && c.startDate < due ? c.startDate : due;
    return (start <= week.to && due >= week.from) || (isThisWeek && due < week.from);
  };
  const order = { doing: 0, todo: 1, done: 2 } as const;
  const found = cards.filter((c) => isIn(c) && (!mine || c.assigneeId === mine.id));
  const ids = new Set(found.map((c) => c.id));
  return found
    .filter((c) => c.parentId === null || !ids.has(c.parentId)) // counted with the card it is part of
    .map((card) => {
      const subs = cards.filter((s) => s.parentId === card.id);
      return {
        card,
        isLate: late(card),
        subtasks: subs.length ? { done: subs.filter((s) => stage(s) === 'done').length, total: subs.length } : card.checkTotal ? { done: card.checkDone, total: card.checkTotal } : null,
      };
    })
    .sort(
      (a, b) =>
        (a.card.assigneeId === null ? 1 : 0) - (b.card.assigneeId === null ? 1 : 0) ||
        (a.card.assigneeId ?? 0) - (b.card.assigneeId ?? 0) ||
        order[stage(a.card)] - order[stage(b.card)] ||
        Number(b.isLate) - Number(a.isLate) ||
        (a.card.dueDate ?? '9').localeCompare(b.card.dueDate ?? '9') ||
        a.card.number - b.card.number,
    );
}

/**
 * This week's tables and the next week's, for everyone on the board or for someone's own work: the page shows them, and
 * the AI reads them. On someone's own board everyone's is also what they have given others to do on other boards.
 */
export function weeklyTables(data: Pick<BoardDetail, 'cards' | 'columns' | 'given'>, mine: User | null) {
  const weeks = weeksFrom(mondayOf(today()));
  const cards = [...data.cards, ...(data.given ?? []).filter((g) => !data.cards.some((c) => c.id === g.id))];
  const tables = weeks.map((week, i) => ({ week, rows: rowsOf({ cards, columns: data.columns }, week, i === 0, mine) }));
  return { weeks, tables, ids: [...new Set(tables.flatMap((t) => t.rows.map((r) => r.card.id)))] };
}

export const WEEKLY_SYSTEM = `당신은 팀의 주간 보고를 짧게 정리하는 도우미입니다. 아래 표만 근거로, 메일 본문에 그대로 붙여 넣을 수 있게 한국어 존댓말로 쓰세요.
정확히 두 줄로 쓰세요. 첫 줄은 '이번 주:'로, 둘째 줄은 '다음 주:'로 시작하고, 각 줄은 한두 문장입니다.
- 이번 주 줄: 끝낸 일, 진행 중인 일, 지연된 일을 개수와 함께 쓰고, 중요한 일은 제목을 들어 쓰세요. 지연된 일이 있으면 꼭 쓰세요.
- 다음 주 줄: 다음 주에 할 일 가운데 중요한 것을 제목으로 쓰세요. 할 일이 없으면 '예정된 일이 없습니다'라고 쓰세요.
- 메모가 있으면 그 요점을 살리세요.
- 카드 번호(#), 굵은 글씨, 목록 기호, 인사말은 쓰지 마세요. 표에 없는 내용을 지어내지 마세요.`;

const MEMO = 300; // characters of a memo that the AI reads
const opening = (who: string) => `${todayLine()} ${who}의 주간 보고입니다.`;
const REMINDER = `이제 '이번 주:'와 '다음 주:'로 시작하는 두 줄을 쓰세요.`;

/**
 * The tables as the AI reads them, one line for each card, in the words that every AI feature uses. What does not fit
 * is left out, and said to be; the counts stay whole.
 */
export function weeklyFacts(tables: { week: Week; rows: Row[] }[], columns: Column[], users: User[], memoOf: (card: Card, week: Week) => string | undefined, who: string): string {
  const told = people(users);
  const lineOf = ({ card, isLate, subtasks }: Row, week: Week) => {
    const memo = memoOf(card, week);
    const isDone = stageOf(columnsOf(card, columns), card.columnId) === 'done';
    return cardLine(
      cardSays.name(card),
      cardSays.board(card),
      told.assignee(card.assigneeId),
      stageText(columnsOf(card, columns), card.columnId),
      `기간 ${period(card)}`,
      isDone ? isLate && '마감보다 늦게 끝남' : dueText(card.dueDate, false),
      cardSays.priority(card),
      subtasks && cardSays.subtasks(subtasks.done, subtasks.total),
      memo && `메모: ${cut(flat(memo), MEMO)}`,
    );
  };
  const parts = tables.map(({ week, rows }) => {
    const late = rows.filter((r) => r.isLate).length;
    const done = rows.filter((r) => stageOf(columnsOf(r.card, columns), r.card.columnId) === 'done').length;
    const head = `## ${week.name} (${range(week)}): ${rows.length}개${done ? `, 완료 ${done}개` : ''}${late ? `, 지연 ${late}개` : ''}`;
    return { head, lines: rows.length ? rows.map((r) => lineOf(r, week)) : ['- 할 일 없음'] };
  });
  // A week with little to tell takes what it needs, and the others share the rest.
  return share(roomAfter(WEEKLY_SYSTEM, opening(who), REMINDER), parts.map(({ head, lines }) => [1, (size: number) => [head, ...linesThatFit(lines, size - head.length - 1)].join('\n')]))
    .join('\n\n');
}

/** What the AI is asked, for a report of `who`: a board's name, or someone's. */
export const weeklyRequest = (facts: string, who: string) => ({ system: WEEKLY_SYSTEM, prompt: `${opening(who)}\n\n${facts}\n\n${REMINDER}` });

/** The two lines that are asked for, without what a small model adds around them. */
export const reportLines = (text: string) => {
  const all = clean(text).split('\n').map((l) => l.replace(/^[\s\-*•]+/, '').replace(/\*\*/g, '').trim()).filter(Boolean);
  const asked = all.filter((l) => /^(이번|다음) 주\s*:/.test(l));
  return (asked.length ? asked : all).slice(0, 2).join('\n');
};

/** The two lines, in the browser or in the batch. `show` gets what can be read of them so far. */
export async function writeWeekly(facts: string, who: string, stream: Stream, show: (text: string) => void, signal: AbortSignal): Promise<string> {
  let text = '';
  show('');
  await stream(weeklyRequest(facts, who), (part) => {
    text += part;
    show(reportLines(text));
  }, signal);
  const done = reportLines(text);
  if (!done) throw new Error('AI의 답이 비어 있습니다. 다시 써 주세요.');
  return done;
}
