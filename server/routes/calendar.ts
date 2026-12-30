import { z } from 'zod';
import type { CalendarEntry, ImportSource } from '../../shared/calendar.ts';
import { utcDay } from '../../shared/dates.ts';
import { cardPath } from '../../shared/paths.ts';
import { seenCards } from '../access.ts';
import { importedEntries } from '../calendarImport.ts';
import { fail, type App } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { text } from '../schemas.ts';

const day = 86_400_000;
const timestamp = z.union([z.iso.date(), z.iso.datetime().transform((value) => new Date(value).toISOString())]);
const range = z.object({ from: z.iso.date(), to: z.iso.date() }).refine(({ from, to }) =>
  from < to && Date.parse(to) - Date.parse(from) <= 42 * day);
const event = z.object({ title: text(160), start: timestamp, end: timestamp }).refine(({ start, end }) =>
  (start.length === 10) === (end.length === 10) && start < end, '종료일시는 시작일시보다 늦어야 합니다.');
type Range = z.infer<typeof range>;

/**
 * What one's calendar holds from `from` to `to` (not including `to`): one's own events, the start and due days of the
 * cards one does as one may see them, and what one's other calendars hold. As 내 일정 shows it, and Mira reads it.
 */
export function calendarEntries(x: Pick<Ctx, 'all'>, userId: number, { from, to }: Range) {
  const { all } = x;
  const snapshots = (userId: number) => all<{ source: ImportSource; snapshot: string }>(
    'SELECT source, snapshot FROM calendar_imports WHERE user_id = ?', userId);
  {
    // Allow timed events around midnight to appear on the correct date in the viewer's time zone.
    const before = utcDay(Date.parse(from) - day);
    const after = utcDay(Date.parse(to) + day);
    const items: CalendarEntry[] = [];
    {
      for (const row of all<{ id: number; title: string; start: string; end: string }>(
        'SELECT id, title, starts_at AS start, ends_at AS end FROM calendar_events WHERE user_id = ? AND starts_at < ? AND ends_at >= ?',
        userId, after, before,
      )) items.push({ ...row, id: String(row.id), source: 'personal' });
    }
    {
      const access = seenCards(userId);
      const cards = all<{ board_id: number; number: number; title: string; start_date: string | null; due_date: string | null; is_done: number }>(
        `SELECT c.board_id, c.number, c.title, c.start_date, c.due_date, k.is_done
         FROM cards c JOIN columns k ON k.id = c.column_id JOIN boards b ON b.id = c.board_id
         WHERE (c.assignee_id = ? OR (b.personal_of = ? AND c.assignee_id IS NULL))
         AND b.closed_at IS NULL AND ${access.sql}
         AND (c.start_date BETWEEN ? AND ? OR c.due_date BETWEEN ? AND ?)`,
        userId, userId, ...access.args, from, to, from, to);
      for (const card of cards) {
        const href = cardPath(card.board_id, card.number);
        const marks = [['start', card.start_date], ['due', card.due_date]] as const;
        for (const [mark, date] of marks) {
          if (date && date >= from && date < to) items.push({
            id: `${href}:${mark}`, source: 'work', title: card.title, mark, start: date,
            end: utcDay(Date.parse(date) + day), href, done: !!card.is_done,
          });
        }
      }
    }
    const warnings: ImportSource[] = [];
    const imports = snapshots(userId);
    const connections = all<{ source: ImportSource; snapshot: string; synced: number; failed: number }>(
      'SELECT source, snapshot, synced, failed FROM calendar_sync WHERE user_id=?', userId);
    const sync = connections.map(({ source, synced, failed }) => ({ source, synced, failed: !!failed }));
    const manual = imports.filter((row) => !sync.some((link) => link.source === row.source));
    for (const row of [...manual, ...connections]) {
      try {
        items.push(...importedEntries(row.snapshot, row.source, before, after));
      } catch {
        warnings.push(row.source);
      }
    }
    return { items, warnings, sync };
  }
}

export function calendarRoutes(app: App, x: Ctx) {
  const { body, get, insert, run } = x;

  app.get('/api/calendar', (c) => {
    const dates = range.safeParse(c.req.query());
    if (!dates.success) throw fail(400, '조회할 날짜 범위를 확인해 주세요.');
    return c.json(calendarEntries(x, c.get('user').id, dates.data));
  });

  app.post('/api/calendar/events', async (c) => {
    const { title, start, end } = await body(c, event);
    const id = insert('INSERT INTO calendar_events (user_id, title, starts_at, ends_at) VALUES (?, ?, ?, ?)', c.get('user').id, title, start, end);
    return c.json({ id }, 201);
  });

  app.put('/api/calendar/events/:id', async (c) => {
    const userId = c.get('user').id;
    const id = c.req.param('id');
    const { title, start, end } = await body(c, event);
    if (!get('SELECT 1 FROM calendar_events WHERE id = ? AND user_id = ?', id, userId)) throw fail(404, '일정을 찾을 수 없습니다.');
    run('UPDATE calendar_events SET title = ?, starts_at = ?, ends_at = ? WHERE id = ? AND user_id = ?', title, start, end, id, userId);
    return c.json({ ok: true });
  });

  app.delete('/api/calendar/events/:id', (c) => {
    run('DELETE FROM calendar_events WHERE user_id = ? AND id = ?', c.get('user').id, c.req.param('id'));
    return c.json({ ok: true });
  });
}
