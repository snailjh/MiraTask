import { z } from 'zod';
import type { RichNode } from '../../shared/richText.ts';
import type { ReportItems, ReportNote, WorkReportSettings } from '../../shared/types.ts';
import { MOST_SOURCES, MOST_WEEKS, NO_SETTINGS, type ReportItem, reportItems } from '../../shared/workReport.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { CardRow, ReportNoteRow, WorkReportRow } from '../rows.ts';

const MOST_CARDS = 500; // asked for at once
const MOST_LETTERS = 500; // in a note

/** A Monday, as YYYY-MM-DD. */
const monday = z.iso.date().refine((d) => new Date(d).getUTCDay() === 1);

const workSettings = z.object({
  sources: z.array(z.object({ boardId: z.number().int().positive(), onlyOurs: z.boolean() })).max(MOST_SOURCES),
  weeks: z.tuple([z.number().int().min(1).max(MOST_WEEKS), z.number().int().min(1).max(MOST_WEEKS)]),
  order: z.array(z.string().regex(/^[bc]\d+$/)).max(MOST_CARDS),
  dates: z.record(z.string().regex(/^[bc]\d+(?:i\d+)?@\d{4}-\d{2}-\d{2}$/), z.string().trim().max(20)).refine((d) => Object.keys(d).length <= MOST_CARDS, '너무 많습니다.'),
});

/** What is said of cards in the weekly report, week by week. Only the one who does a card writes it; all who see it read it. */
export function reportRoutes(app: App, x: Ctx) {
  const { get, all, run, emit, now, body, sees, seesBoard, cardRow, openBoardRow, workBoardRow, reportDrafts } = x;

  const toNote = (r: ReportNoteRow): ReportNote => ({ cardId: r.card_id, week: r.week, body: r.body, userId: r.user_id, updatedAt: r.updated_at });

  app.get('/api/report-notes', (c) => {
    const weeks = (c.req.query('weeks') ?? '').split(',').filter((w) => monday.safeParse(w).success).slice(0, 4);
    const ids = (c.req.query('ids') ?? '').split(',').map(Number).filter((id) => id > 0).slice(0, MOST_CARDS);
    if (!weeks.length || !ids.length) return c.json<ReportNote[]>([]);
    const userId = c.get('user').id;
    const rows = all<ReportNoteRow>(
      `SELECT * FROM report_notes WHERE week IN (${weeks.map(() => '?').join()}) AND card_id IN (${ids.map(() => '?').join()})`,
      ...weeks,
      ...ids,
    );
    const seen = new Map<number, boolean>();
    const mayRead = (id: number) => {
      if (!seen.has(id)) {
        const card = get<Pick<CardRow, 'id' | 'board_id' | 'parent_id' | 'assignee_id'>>('SELECT id, board_id, parent_id, assignee_id FROM cards WHERE id = ?', id);
        seen.set(id, !!card && sees(card, userId));
      }
      return seen.get(id)!;
    };
    return c.json<ReportNote[]>(rows.filter((r) => mayRead(r.card_id)).map(toNote));
  });

  /** An empty note takes away what was written. */
  app.put('/api/cards/:id/report-notes/:week', async (c) => {
    const card = cardRow(c, 'work');
    const week = monday.safeParse(c.req.param('week')).data;
    if (!week) throw fail(400, '주의 시작일(월요일)을 확인해 주세요.');
    const { body: said } = await body(c, z.object({ body: z.string().trim().max(MOST_LETTERS) }));
    if (said) {
      run(
        'INSERT INTO report_notes (card_id, week, body, user_id, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET body = excluded.body, user_id = excluded.user_id, updated_at = excluded.updated_at',
        card.id, week, said, c.get('user').id, now(),
      );
    } else run('DELETE FROM report_notes WHERE card_id = ? AND week = ?', card.id, week);
    emit({ type: 'board', boardId: card.board_id });
    return c.json({ ok: true });
  });

  /** What a team's 주간업무 is made of. Boards that the one who asks does not see are left out of it for them. */
  app.get('/api/boards/:id/work-report', (c) => {
    const board = openBoardRow(c);
    const r = get<WorkReportRow>('SELECT * FROM work_reports WHERE board_id = ?', board.id);
    const saved = r ? workSettings.safeParse(JSON.parse(r.settings)).data : undefined;
    const settings = saved ?? NO_SETTINGS;
    const userId = c.get('user').id;
    return c.json<WorkReportSettings>({ ...settings, sources: settings.sources.filter((s) => seesBoard(s.boardId, userId)) });
  });

  /**
   * Anyone who works on the board changes it for all. Boards they do not see, which others put in, are kept. One's own
   * board has all their cards already, and takes in no other.
   */
  app.put('/api/boards/:id/work-report', async (c) => {
    const board = workBoardRow(c);
    const userId = c.get('user').id;
    if (board.personal_of !== null && board.personal_of !== userId) throw fail(403, '다른 사람의 개인 보드에서는 할 수 없는 일입니다.');
    const next = await body(c, workSettings);
    if (board.personal_of !== null) next.sources = [];
    const r = get<WorkReportRow>('SELECT * FROM work_reports WHERE board_id = ?', board.id);
    const before = (r && workSettings.safeParse(JSON.parse(r.settings)).data) || NO_SETTINGS;
    const unseen = board.personal_of === null ? before.sources.filter((s) => !seesBoard(s.boardId, userId)) : [];
    const isTeams = (id: number) => id !== board.id && !!get('SELECT 1 FROM boards WHERE id = ? AND personal_of IS NULL', id) && seesBoard(id, userId);
    const sources = [...next.sources.filter((s) => isTeams(s.boardId)), ...unseen]
      .filter((s, i, all) => all.findIndex((o) => o.boardId === s.boardId) === i)
      .slice(0, MOST_SOURCES);
    const dates = Object.fromEntries(Object.entries(next.dates).filter(([, v]) => v));
    run(
      'INSERT INTO work_reports (board_id, settings, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET settings = excluded.settings, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
      board.id, JSON.stringify({ ...next, sources, dates }), userId, now(),
    );
    emit({ type: 'board', boardId: board.id });
    return c.json({ ok: true });
  });

  /**
   * What cards say in the 주간업무: the list under the heading 보고 in each body, of the cards the user sees. For the
   * `drafts`, the 과제 that have no such list, what the AI wrote instead, and which of them it is still writing.
   */
  app.get('/api/report-items', (c) => {
    const idsOf = (name: string) => [...new Set((c.req.query(name) ?? '').split(',').map(Number).filter((id) => id > 0))].slice(0, MOST_CARDS);
    const userId = c.get('user').id;
    const seen = (ids: number[]) =>
      ids.length
        ? all<Pick<CardRow, 'id' | 'board_id' | 'parent_id' | 'assignee_id' | 'description'>>(
            `SELECT id, board_id, parent_id, assignee_id, description FROM cards WHERE id IN (${ids.map(() => '?').join()})`,
            ...ids,
          ).filter((r) => sees(r, userId))
        : [];
    const items: Record<number, ReportItem[]> = {};
    for (const r of seen(idsOf('ids'))) {
      let doc: RichNode | null = null;
      try {
        doc = r.description ? (JSON.parse(r.description) as RichNode) : null;
      } catch {
        continue;
      }
      const found = reportItems(doc);
      if (found.length) items[r.id] = found;
    }
    const wanted = seen(idsOf('drafts')).map((r) => r.id);
    const drafts = reportDrafts.want(wanted);
    const writing = reportDrafts.writing(wanted);
    const now = reportDrafts.now();
    return c.json<ReportItems>({ items, drafts, writing, now: now !== null && writing.includes(now) ? now : null });
  });
}
