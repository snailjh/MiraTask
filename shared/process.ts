import { utcDay } from './dates.ts';
import { isFreeDay } from './holidays.ts';

/** One step of a business process. Steps are kept in an order in which none comes before one it waits for. */
export interface Step {
  id: number;
  title: string;
  /** What to do. Becomes the body of the card. */
  note: string;
  assigneeId: number | null;
  /** Working days. */
  days: number;
  /** The steps that come first: it waits for them to end, */
  after: number[];
  /**
   * or, for those of them that are here, not at all: it begins as soon as they could ("함께 시작"), waiting only for
   * what they wait for. Such a step comes before it in the flow, but nothing waits for it there, so that it can be an
   * ordinary one with days to spare in the middle of a process.
   */
  together?: number[];
  /** Only in a process that is being carried out: when it is to begin and end, */
  from?: string | null;
  to?: string | null;
  /** the day the work on it has begun, */
  start?: string | null;
  /** and how many working days it begins after the last of those that it waits for has ended. */
  lag?: number;
}

export const MAX_STEPS = 60;
export const MAX_DAYS = 250;

/** Puts steps after those they wait for, and otherwise leaves them as they are. Null when they wait for each other in a circle. */
export function inOrder<T extends Pick<Step, 'id' | 'after'>>(steps: T[]): T[] | null {
  const left = [...steps];
  const done = new Set<number>();
  const sorted: T[] = [];
  while (left.length) {
    const at = left.findIndex((s) => s.after.every((id) => done.has(id)));
    if (at < 0) return null;
    const [next] = left.splice(at, 1);
    done.add(next.id);
    sorted.push(next);
  }
  return sorted;
}

/** Everything that has to be finished before a step, directly or not. */
export function allBefore(steps: Pick<Step, 'id' | 'after'>[], id: number): Set<number> {
  const found = new Set<number>();
  const queue = [...(steps.find((s) => s.id === id)?.after ?? [])];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (found.has(next)) continue;
    found.add(next);
    queue.push(...(steps.find((s) => s.id === next)?.after ?? []));
  }
  return found;
}

type Link = Pick<Step, 'id' | 'after' | 'together'>;

/** Whether a step does not wait for another one before it, but begins together with it. */
export const isTogether = (step: Pick<Step, 'together'>, id: number) => !!step.together?.includes(id);

/** A step with `together` kept to the steps that it comes after, and left out when there are none. */
export function tidy<T extends Link>(step: T): T {
  const together = step.together?.filter((id) => step.after.includes(id));
  if (together?.length && together.length === step.together!.length) return step;
  if (!('together' in step)) return step;
  const { together: _, ...rest } = step;
  return (together?.length ? { ...rest, together } : rest) as T;
}

/** Whether a step begins only after another one has ended, by way of other steps: the first link from it waits for its end. */
function endsBefore(steps: Link[], from: number, to: number): boolean {
  return steps.some((x) => x.after.includes(from) && !isTogether(x, from) && (x.id === to || allBefore(steps, to).has(x.id)));
}

/**
 * Leaves out links that follow from others: with 1 → 2 → 3, also writing 1 → 3 says nothing new. A link that waits for
 * the end of a step follows only from a way that waits for that end too.
 */
export function withoutDetours<T extends Link>(steps: T[]): T[] {
  return steps.map((s) =>
    tidy({
      ...s,
      after: s.after.filter((id) => !s.after.some((other) => other !== id && (isTogether(s, id) ? allBefore(steps, other).has(id) : endsBefore(steps, id, other)))),
    }),
  );
}

/**
 * Takes a step out. What came after it now comes after what was before it: only for that to begin where both links
 * were so, and otherwise for it to end.
 */
export function withoutStep<T extends Link>(steps: T[], id: number): T[] {
  const gone = steps.find((s) => s.id === id);
  const before = gone?.after ?? [];
  return steps
    .filter((s) => s.id !== id)
    .map((s) => {
      if (!s.after.includes(id)) return s;
      const kept = s.after.filter((x) => x !== id);
      const inherited = before.filter((x) => !kept.includes(x) || isTogether(s, x));
      const loose = new Set([...(s.together ?? []).filter((x) => x !== id && !inherited.includes(x))]);
      for (const x of inherited) if (isTogether(s, id) && isTogether(gone!, x)) loose.add(x);
      return tidy({ ...s, after: [...new Set([...kept, ...inherited])], together: [...loose] });
    });
}

/** Where a step is moved to: next to another one, at the same time as it, or between two rows of steps. */
export type Spot = { beside: number; isLeft: boolean } | { above: number[]; below: number[] };

/** Moves a step, with the links that its new place asks for. */
export function moveStep<T extends Link>(steps: T[], id: number, spot: Spot): T[] {
  const step = steps.find((s) => s.id === id);
  const rest = withoutStep(steps, id);
  if (!step) return steps;
  let after: number[];
  let at: number;
  let links: T[];
  // Beside another one it is linked as that one is; between rows, it waits for the ends.
  let together: number[] = [];
  if ('beside' in spot) {
    at = rest.findIndex((s) => s.id === spot.beside);
    if (at < 0) return steps;
    after = rest[at].after;
    together = rest[at].together ?? [];
    if (!spot.isLeft) at++;
    links = rest.map((s) => (s.after.includes(spot.beside) ? { ...s, after: [...s.after, id], together: isTogether(s, spot.beside) ? [...(s.together ?? []), id] : s.together } : s));
  } else {
    after = rest.filter((s) => spot.above.includes(s.id)).map((s) => s.id);
    at = rest.findLastIndex((s) => spot.above.includes(s.id)) + 1;
    links = rest.map((s) => (spot.below.includes(s.id) ? { ...s, after: [...s.after.filter((x) => !spot.above.includes(x)), id] } : s));
  }
  return inOrder(withoutDetours(links.toSpliced(at, 0, tidy({ ...step, after, together })))) ?? steps;
}

export interface Slot {
  /** The working day it can start on, counted from 0. */
  start: number;
  /** The working day after its last one. */
  end: number;
  /** How many days late it can be without delaying the whole process. */
  slack: number;
  isCritical: boolean;
}

/**
 * When each step can happen, for steps in order. The longest chain of steps is the critical path: the steps without
 * days to spare. In a process of steps that all wait for each other in one line, that is all of them.
 */
export function plan(steps: Pick<Step, 'id' | 'after' | 'together' | 'days' | 'lag'>[]): { slots: Map<number, Slot>; days: number } {
  const slots = new Map<number, Slot>();
  for (const s of steps) {
    const gates = s.after.map((id) => (isTogether(s, id) ? slots.get(id)!.start : slots.get(id)!.end));
    const start = (gates.length ? Math.max(...gates) : 0) + (s.lag ?? 0);
    slots.set(s.id, { start, end: start + s.days, slack: 0, isCritical: false });
  }
  const days = Math.max(0, ...[...slots.values()].map((s) => s.end));
  const byId = new Map(steps.map((s) => [s.id, s]));
  // The latest day each step may end on without delaying the last one.
  const latest = new Map<number, number>(steps.map((s) => [s.id, days]));
  /** What a step waits for has to end by `begin`; what it begins together with does not, but what that waits for does. */
  const hold = (s: (typeof steps)[number], begin: number) => {
    for (const id of s.after) {
      if (isTogether(s, id)) hold(byId.get(id)!, begin - (byId.get(id)!.lag ?? 0));
      else latest.set(id, Math.min(latest.get(id)!, begin));
    }
  };
  for (const s of steps.toReversed()) {
    const slot = slots.get(s.id)!;
    const end = latest.get(s.id)!;
    slot.slack = end - slot.end;
    hold(s, end - s.days - (s.lag ?? 0));
  }
  for (const slot of slots.values()) slot.isCritical = !slot.slack;
  return { slots, days };
}

/**
 * Makes a step an ordinary one, with days to spare, where it is: what comes right after it begins together with it
 * instead of waiting for its end. Null when it would still hold up the end, as it takes longer than all after it.
 */
export function withSlack<T extends Link & Pick<Step, 'days'>>(steps: T[], id: number): T[] | null {
  const next = new Set(steps.filter((s) => s.after.includes(id) && !isTogether(s, id)).map((s) => s.id));
  if (!next.size) return null;
  const now = steps.map((s) => (next.has(s.id) ? { ...s, together: [...(s.together ?? []), id] } : s));
  return plan(now).slots.get(id)?.slack ? now : null;
}

/**
 * Puts a step on the critical path, the other way round: what begins together with it waits for its end again, and
 * when it still has days to spare, what is under way there when it ends waits for it as well.
 */
export function withoutSlack<T extends Link & Pick<Step, 'days'>>(steps: T[], id: number): T[] {
  if (!plan(steps).slots.get(id)?.slack) return steps;
  steps = steps.map((s) => (isTogether(s, id) ? tidy({ ...s, together: s.together!.filter((x) => x !== id) }) : s));
  const { slots } = plan(steps);
  const step = slots.get(id);
  if (!step?.slack) return steps;
  const start = Math.max(...[...slots.values()].filter((s) => s.isCritical && s.start <= step.end).map((s) => s.start));
  return inOrder(withoutDetours(steps.map((s) => {
    const slot = slots.get(s.id)!;
    return slot.isCritical && slot.start === start ? { ...s, after: [...s.after, id] } : s;
  })))!;
}

const isWorkday = (date: Date) => !isFreeDay(utcDay(date));

/** The date of a working day, counted from 0 on the first one at or after `from`. Weekends and public holidays are left out. */
export function workday(from: string, n: number): string {
  const date = new Date(`${from}T00:00:00Z`);
  const next = () => date.setUTCDate(date.getUTCDate() + 1);
  while (!isWorkday(date)) next();
  for (let left = n; left > 0; ) {
    next();
    if (isWorkday(date)) left--;
  }
  return utcDay(date);
}

/** The date some working days later, or earlier when `n` is negative. */
export function shiftDate(from: string, n: number): string {
  const date = new Date(`${from}T00:00:00Z`);
  for (let left = Math.abs(n); left > 0; ) {
    date.setUTCDate(date.getUTCDate() + Math.sign(n));
    if (isWorkday(date)) left--;
  }
  return utcDay(date);
}

/** By how many working days the day after `from` and the day after `to` are apart. */
export function daysApart(from: string, to: string): number {
  if (from > to) return -daysApart(to, from);
  let count = 0;
  for (const date = new Date(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); date.getTime() < end; ) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (isWorkday(date)) count++;
  }
  return count;
}

/**
 * How many working days each later step has to move when the due date of one step changes.
 * A step follows the latest of those it waits for, and so keeps any time that was left between them.
 * `steps` are in order. Those that are done stay where they are.
 */
export function shiftsAfter(steps: (Pick<Step, 'id' | 'after' | 'together'> & { dueDate: string | null; isDone: boolean })[], id: number, oldDue: string | null): Map<number, number> {
  const now = new Map(steps.map((s) => [s.id, s.dueDate]));
  const was = new Map(now).set(id, oldDue);
  const latest = (dates: Map<number, string | null>, after: number[]) => after.map((x) => dates.get(x) ?? '').toSorted().at(-1);
  const shifts = new Map<number, number>();
  for (const s of steps) {
    if (s.id === id || s.isDone || !s.dueDate) continue;
    // What begins together with a step does not move with its end.
    const waits = s.after.filter((x) => !isTogether(s, x));
    const [from, to] = [latest(was, waits), latest(now, waits)];
    const days = from && to ? daysApart(from, to) : 0;
    if (!days) continue;
    shifts.set(s.id, days);
    now.set(s.id, shiftDate(s.dueDate, days));
  }
  return shifts;
}

/** How many working days there are from one date until another, at least one. */
export function workdays(from: string, to: string): number {
  let count = 0;
  for (const date = new Date(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); date.getTime() <= end && count < MAX_DAYS; date.setUTCDate(date.getUTCDate() + 1)) {
    if (isWorkday(date)) count++;
  }
  return Math.max(1, count);
}

type Placed = Pick<Step, 'id' | 'after' | 'together' | 'days' | 'from' | 'to'>;

/** Where steps in order lie, in working days from `origin`, and what each of them comes right after. Those without dates come as early as they can. */
function placesOf(steps: Placed[], origin: string) {
  const places = new Map<number, { start: number; end: number; lag: number; last: number[] }>();
  for (const s of steps) {
    const gates = s.after.map((id) => (isTogether(s, id) ? places.get(id)!.start : places.get(id)!.end));
    const base = gates.length ? Math.max(...gates) : 0;
    const start = s.from && s.to ? daysApart(origin, workday(s.from, 0)) : base;
    places.set(s.id, { start, end: start + s.days, lag: start - base, last: s.after.filter((_, i) => gates[i] === base) });
  }
  return places;
}

/** Steps in order, with the time between them that their dates leave. */
export function withLags<T extends Placed>(steps: T[], firstDay: string): T[] {
  const places = placesOf(steps, workday(firstDay, 0));
  return steps.map((s) => ({ ...s, lag: places.get(s.id)!.lag }));
}

/** The dates of a step when one or both are changed. One that would begin after its end is moved as a whole. */
export function datesOf(old: Pick<Step, 'days' | 'from' | 'to'>, change: Pick<Step, 'from' | 'to'>): { from: string; to: string } | null {
  const from = change.from ?? old.from ?? change.to;
  const to = change.to ?? old.to ?? change.from;
  if (!(change.from || change.to) || !from || !to) return null;
  if (from <= to) return { from, to };
  return change.to ? { from: to, to } : { from, to: workday(from, old.days - 1) };
}

/**
 * The new dates of the steps when some have changed; those that keep theirs are left out. Both lists are in order.
 * A step follows the latest of those it waits for, and so keeps any time that was left between them, but not when it
 * now comes after other ones. Those that are done stay where they are.
 */
export function reschedule(
  before: Placed[],
  after: (Pick<Step, 'id' | 'after' | 'together' | 'days'> & { dates?: { from: string; to: string } | null; isDone?: boolean })[],
  firstDay: string,
): Map<number, { from: string; to: string }> {
  const origin = workday(firstDay, 0);
  const was = placesOf(before, origin);
  const ends = new Map<number, number>();
  const starts = new Map<number, number>();
  const moved = new Map<number, { from: string; to: string }>();
  for (const s of after) {
    if (s.dates) {
      const start = daysApart(origin, workday(s.dates.from, 0));
      starts.set(s.id, start);
      ends.set(s.id, start + workdays(s.dates.from, s.dates.to));
      moved.set(s.id, s.dates);
      continue;
    }
    const old = was.get(s.id);
    const dates = before.find((b) => b.id === s.id);
    const isSame = old && (s.after.length ? old.last.some((id) => s.after.includes(id)) : !old.last.length);
    const base = s.after.length ? Math.max(...s.after.map((id) => (isTogether(s, id) ? starts.get(id)! : ends.get(id)!))) : 0;
    const start = old && s.isDone ? old.start : base + (isSame ? old.lag : 0);
    const end = start + s.days;
    starts.set(s.id, start);
    ends.set(s.id, end);
    if (start === old?.start && end === old.end) continue;
    moved.set(s.id, {
      from: (start === old?.start && dates?.from) || shiftDate(origin, start),
      to: (end === old?.end && dates?.to) || shiftDate(origin, end - 1),
    });
  }
  return moved;
}

/** A step with its dates, to work out how it goes on. */
export interface Dated {
  id: number;
  after: number[];
  together?: number[];
  /** When it is to begin and end, as planned now. */
  from: string | null;
  to: string | null;
  startDate: string | null;
  doneDate: string | null;
  state: 'todo' | 'doing' | 'done';
}

/**
 * When each step will have ended if the rest takes as long as planned: nothing ends before today that is not done,
 * and a late step holds up those that wait for it. `steps` are in order. Steps without dates are left out.
 */
export function forecast(steps: Dated[], today: string): Map<number, string> {
  const ends = new Map<number, string>();
  const starts = new Map<number, string>();
  for (const s of steps) {
    if (!s.to) continue;
    if (s.state === 'done') {
      starts.set(s.id, s.startDate ?? s.from ?? s.to);
      ends.set(s.id, s.doneDate ?? s.to);
      continue;
    }
    if (s.state === 'doing') {
      starts.set(s.id, s.startDate ?? s.from ?? today);
      ends.set(s.id, s.to > today ? s.to : today);
      continue;
    }
    const from = s.from ?? s.to;
    // It waits for the end of what comes before it, or only for the beginning of what it may be done together with.
    const before = s.after.flatMap((id) => (isTogether(s, id) ? (starts.has(id) ? [starts.get(id)!] : []) : ends.has(id) ? [shiftDate(ends.get(id)!, 1)] : []));
    const start = workday([from, today, ...before].toSorted().at(-1)!, 0);
    starts.set(s.id, start);
    ends.set(s.id, start === from ? s.to : workday(start, workdays(from, s.to) - 1));
  }
  return ends;
}

/** How long the step of a card takes, as its dates say. They may have been changed by hand. */
export const daysOf = (card: { dueFrom: string | null; dueDate: string | null }) =>
  card.dueFrom && card.dueDate ? workdays(card.dueFrom.slice(0, 10), card.dueDate) : 1;

/** A change to the process of a board. The steps are its cards. */
export interface ProcessChange {
  /** All steps in order, with only what is new about them. New ones have a negative id. */
  steps: ({ id: number } & Partial<Omit<Step, 'id' | 'lag'>>)[];
  /** The cards to delete. Any that are in neither list stay. */
  remove: number[];
}

/** What has to be sent to turn some steps into others. */
export function changeOf(before: Step[], after: Step[]): ProcessChange {
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));
  return {
    steps: after.map((s) => {
      const old = before.find((b) => b.id === s.id);
      if (!old) return { id: s.id, title: s.title, note: s.note, assigneeId: s.assigneeId, days: s.days, after: s.after, together: s.together ?? [] };
      return {
        id: s.id,
        ...(s.title !== old.title && { title: s.title }),
        ...(s.assigneeId !== old.assigneeId && { assigneeId: s.assigneeId }),
        ...(s.days !== old.days && { days: s.days }),
        ...(!same(s.after, old.after) && { after: s.after }),
        ...(!same(s.together ?? [], old.together ?? []) && { together: s.together ?? [] }),
        ...(s.from && s.from !== old.from && { from: s.from }),
        ...(s.to && s.to !== old.to && { to: s.to }),
        ...(s.start && old.start && s.start !== old.start && { start: s.start }),
      };
    }),
    remove: before.filter((b) => !after.some((s) => s.id === b.id)).map((b) => b.id),
  };
}

/** Why a card cannot leave its place yet. `before` are the unfinished cards it comes after. */
export const waitText = (before: { number: number; title: string }[]) =>
  `앞 단계를 먼저 완료해야 옮길 수 있습니다: ${before.map((c) => `#${c.number} ${c.title}`).join(', ')}`;
