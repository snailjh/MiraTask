import { people } from './aiText.ts';
import { calendarFacts, calendarWindow, hasCalendarFacts, PERSONAL_TASK, withCalendar, writeCalendar } from './calendarSummary.ts';
import type { CalendarEntry, SyncStatus } from './calendar.ts';
import { delaysOf, DELAYS } from './delay.ts';
import { today } from './format.ts';
import { overviewFacts, planOverview } from './overview.ts';
import { SUMMARY, type Stream, type SummaryKind, type Task, writeSummary } from './summary.ts';
import type { BoardDetail, BoardItem, CardNote, Notice, ReportNote, User } from './types.ts';
import { weeklyFacts, weeklyTables, writeWeekly } from './weekly.ts';

export const TASKS: Record<'board' | 'delays', Task> = { board: SUMMARY, delays: DELAYS };
const isWeekly = (kind: SummaryKind): kind is 'weekly' | 'weekly-mine' => kind === 'weekly' || kind === 'weekly-mine';

/** Writes one of a kind, in the browser or in the batch, for `name` as summaryFacts gives it. */
export const writeKind = (kind: SummaryKind, facts: string, name: string, stream: Stream, show: (text: string) => void, signal: AbortSignal) =>
  kind === 'personal' ? hasCalendarFacts(facts) ? writeCalendar(facts, name, stream, show, signal, PERSONAL_TASK) : writeSummary(SUMMARY, facts, name, stream, show, signal) : kind === 'calendar' ? writeCalendar(facts, name, stream, show, signal) : isWeekly(kind) ? writeWeekly(facts, name, stream, show, signal) : writeSummary(TASKS[kind], facts, name, stream, show, signal);

/**
 * What the AI is given to sum up a board for someone, read through `get` as them: the same as their page gives it.
 * Empty when there is nothing to tell; null when they may not see the board.
 */
export async function summaryFacts(get: <T>(path: string) => Promise<T | null>, userId: number, boardId: number, kind: SummaryKind): Promise<{ facts: string; name: string } | null> {
  const [data, users] = await Promise.all([get<BoardDetail>(`/api/boards/${boardId}`), get<User[]>('/api/users')]);
  const me = users?.find((u) => u.id === userId);
  if (!data || !users || !me) return null;
  if (kind === 'calendar') {
    const boards = await get<BoardItem[]>('/api/boards');
    if (!boards?.some((board) => board.id === boardId && board.isPersonal)) return null;
    const { from, to } = calendarWindow();
    const calendar = await get<{ items: CalendarEntry[]; warnings: string[]; sync: SyncStatus[] }>(`/api/calendar?from=${from}&to=${to}`);
    if (calendar && !calendar.sync.length && !calendar.items.some((item) => item.source !== 'work')) return { facts: '', name: me.name };
    return calendar ? { facts: calendarFacts(calendar.items, [...calendar.warnings, ...calendar.sync.filter((item) => item.failed).map((item) => item.source)], from, to), name: me.name } : null;
  }
  const notesOf = async (ids: number[]) => (ids.length ? ((await get<CardNote[]>(`/api/card-notes?ids=${ids}`)) ?? []) : []);
  if (isWeekly(kind)) {
    // The same tables as on the page, with the memos of the weeks.
    const mine = kind === 'weekly-mine' ? me : null;
    const { weeks, tables, ids } = weeklyTables(data, mine);
    const notes = ids.length ? ((await get<ReportNote[]>(`/api/report-notes?weeks=${weeks.map((w) => w.from)}&ids=${ids}`)) ?? []) : [];
    const who = mine?.name ?? data.board.name;
    return { facts: weeklyFacts(tables, data.columns, users, (card, week) => notes.find((n) => n.cardId === card.id && n.week === week.from)?.body, who), name: who };
  }
  if (kind === 'delays') {
    const steps = data.cards.filter((c) => c.process).toSorted((a, b) => a.process!.step - b.process!.step);
    const found = delaysOf(steps, data.columns, today());
    return { facts: found ? found.facts(await notesOf(found.ids), people(users)) : '', name: me.name };
  }
  const [boards, notices] = await Promise.all([get<BoardItem[]>('/api/boards'), get<Notice[]>('/api/notices')]);
  const plan = planOverview(data, boards ?? [], notices ?? [], me);
  const work = overviewFacts(plan, await notesOf(plan.toRead.map((c) => c.id)), users).facts;
  if (kind === 'personal') {
    if (!boards?.some((board) => board.id === boardId && board.isPersonal)) return null;
    const calendar = await summaryFacts(get, userId, boardId, 'calendar');
    return calendar ? { facts: withCalendar(work, calendar.facts), name: me.name } : null;
  }
  return { facts: work, name: me.name };
}
