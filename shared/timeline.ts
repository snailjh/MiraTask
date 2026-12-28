import { daysApart, forecast, shiftDate, type Dated } from './process.ts';
import type { Card, Column } from './types.ts';
import { formatDay, stageOf } from './format.ts';

export const later = (...dates: (string | null | undefined)[]) => dates.filter((d) => !!d).toSorted().at(-1) as string;
export const span = (from: string, to: string) => (from === to ? formatDay(from) : `${formatDay(from)} ~ ${formatDay(to)}`);

/** A step on the time line. */
export interface Row {
  card: Card;
  state: Dated['state'];
  /** What the bar covers: what has happened, or else what is planned. Null without an end date. */
  from: string | null;
  to: string | null;
  /** Until when it runs past its end, which is today. */
  overdue: string | null;
  /** How long it can be late. */
  free: string | null;
  /** By how many working days it ends later than first planned. */
  late: number;
}

export function toRow(card: Card, columns: Column[], now: string): Row {
  const state = stageOf(columns, card.columnId);
  const planned = card.process!.planned.to;
  const due = card.dueDate;
  const from = (state !== 'todo' && card.startDate) || card.dueFrom?.slice(0, 10) || due;
  const to = (state === 'done' && card.doneDate) || due;
  if (!from || !to) return { card, state, from: null, to: null, overdue: null, free: null, late: 0 };
  const overdue = state !== 'done' && to < now ? now : null;
  return {
    card,
    state,
    from: from < to ? from : to,
    to,
    overdue,
    free: state !== 'done' && card.process!.slack ? shiftDate(to, card.process!.slack) : null,
    late: planned ? daysApart(planned, overdue ?? to) : 0,
  };
}

/** When the whole ends if it goes on like this, against what was first planned. */
export function outlook(cards: Card[], columns: Column[], now: string) {
  const steps = cards.map((c): Dated => ({ id: c.id, after: c.after, together: c.together, from: c.dueFrom?.slice(0, 10) ?? null, to: c.dueDate, startDate: c.startDate, doneDate: c.doneDate, state: stageOf(columns, c.columnId) }));
  const end = later(...forecast(steps, now).values()) as string | undefined;
  const planned = later(...cards.map((c) => c.process!.planned.to)) as string | undefined;
  return { end, planned, late: end && planned ? daysApart(planned, end) : 0, isDone: steps.every((s) => s.state === 'done') };
}
