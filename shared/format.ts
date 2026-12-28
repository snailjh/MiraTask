import { localDay } from './dates.ts';
import { stageOf, type Card, type Column, type Priority } from './types.ts';

export { stageOf };

export const PRIORITY_NAMES: Record<Priority, string> = {
  low: '낮음',
  medium: '보통',
  high: '높음',
  urgent: '긴급',
};

type Cards = { cards: Card[]; columns: Column[] };

/** The earlier steps of its process that are not done yet: those it waits for, and those that the ones it begins together with wait for. */
export function unfinishedBefore(card: Card, { cards, columns }: Cards): { number: number; title: string }[] {
  if (card.from) return card.from.waitsFor;
  const waited = new Set<number>();
  const seen = new Set<number>();
  const walk = (c: Card) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    for (const id of c.after) {
      if (!c.together?.includes(id)) waited.add(id);
      else {
        const before = cards.find((x) => x.id === id);
        if (before) walk(before);
      }
    }
  };
  walk(card);
  return waited.size ? cards.filter((c) => waited.has(c.id) && stageOf(columns, c.columnId) !== 'done') : [];
}

/** Whether a card has to wait for an earlier step of its process. */
export const isWaiting = (card: Card, data: Cards): boolean =>
  stageOf(data.columns, card.columnId) !== 'done' && unfinishedBefore(card, data).length > 0;

/** For a step of a process that could be started but was not: for how many days that has been planned. Otherwise null. */
export function daysUnstarted(card: Card, data: Cards): number | null {
  if (!card.process || stageOf(data.columns, card.columnId) !== 'todo' || unfinishedBefore(card, data).length) return null;
  const late = card.dueFrom ? -daysUntil(card.dueFrom.slice(0, 10)) : 0;
  // The first steps wait for their day. The others can start as soon as what comes before is done.
  return card.after.length || late >= 0 ? Math.max(0, late) : null;
}

/** Whether a card may be moved to a column. Until the earlier steps are done, only back to the start. */
export const canEnter = (card: Card, columnId: number, data: Cards): boolean =>
  columnId === card.columnId || columnId === data.columns.find((c) => !c.isDone)?.id || !unfinishedBefore(card, data).length;

const DAY = 86_400_000;

/** Days from today until a YYYY-MM-DD date; negative when it has passed. */
export function daysUntil(date: string): number {
  const now = new Date();
  return Math.round((Date.parse(date) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
}

export function formatDue(date: string): string {
  const days = daysUntil(date);
  if (days === 0) return '오늘';
  if (days === 1) return '내일';
  if (days === -1) return '어제';
  const [y, m, d] = date.split('-').map(Number);
  return y === new Date().getFullYear() ? `${m}월 ${d}일` : `${y}. ${m}. ${d}.`;
}

/** Today where the user is. */
export const today = () => localDay();

/** How many weeks there are until a due date, counted from `from`, and how many of them have passed. */
export function weeksUntil(due: string, from: string | null): { total: number; passed: number } {
  const gone = from ? -daysUntil(localDay(new Date(from))) : 0; // negative before the start of a step of a process
  const left = daysUntil(due);
  const total = Math.max(1, Math.ceil((gone + left) / 7));
  return { total, passed: left < 0 ? total : Math.min(total, Math.max(0, Math.floor(gone / 7))) };
}

/** A date with its weekday, like 12월 8일 (화). */
export const formatDay = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number);
  return `${date.slice(0, 4) === today().slice(0, 4) ? '' : `${y}년 `}${m}월 ${d}일 (${'일월화수목금토'[new Date(date).getUTCDay()]})`;
};

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}시간 전`;
  return date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}
