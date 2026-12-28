import { LANGUAGE_IDS, resolveLanguage } from '../../shared/locales.ts';
import { z } from 'zod';
import { SUMMARY_KINDS, type SummaryKind } from '../../shared/summary.ts';
import type { Progress, StoredSummary, SummaryRun } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { SummaryBatch } from '../summaries.ts';

/** -1 is as the page is opened, which the browser does, not the batch. */
export const HOURS = [-1, 0, 1, 2, 3, 6, 12, 24] as const;
const kindOf = (kind: string): SummaryKind => {
  if (!SUMMARY_KINDS.includes(kind as SummaryKind)) throw fail(404, '없는 주소입니다.');
  return kind as SummaryKind;
};

/** What the AI has made of a board for each person, and the batch that writes it anew. */
export function summaryRoutes(app: App, x: Ctx, batch: SummaryBatch) {
  const { body, boardRow, emit, requireSuper } = x;
  app.get('/api/boards/:id/calendar-summary', async (c) => {
    const b = boardRow(c);
    const me = c.get('user');
    if (b.personal_of !== me.id) throw fail(403, '본인의 내 작업에서만 개인 일정을 안내합니다.');
    c.header('Cache-Control', 'no-store');
    // Nothing to read for one who has neither added a schedule nor connected a calendar.
    if (!x.get('SELECT 1 FROM calendar_events WHERE user_id = ? UNION ALL SELECT 1 FROM calendar_imports WHERE user_id = ? UNION ALL SELECT 1 FROM calendar_sync WHERE user_id = ? LIMIT 1', me.id, me.id, me.id)) return c.json({ facts: '', name: me.name });
    const found = await batch.factsOf(me.id, b.id, 'calendar');
    if (!found) throw fail(404, '개인 일정을 읽지 못했습니다.');
    return c.json(found);
  });

  /** Also says that the user is looking at it, which keeps it in the batch. */
  app.get('/api/boards/:id/summaries/:kind', (c) => {
    const b = boardRow(c);
    if (['calendar', 'personal'].includes(c.req.param('kind')) && b.personal_of !== c.get('user').id) throw fail(403, '본인의 내 작업에서만 개인 일정을 안내합니다.');
    const r = batch.viewed(c.get('user').id, b.id, kindOf(c.req.param('kind')), resolveLanguage(null, [c.req.header('accept-language') ?? 'ko']));
    return c.json<StoredSummary>({ text: r.text, factsHash: r.facts_hash, writtenAt: r.written_at, error: r.error, every: b.closed_at ? 0 : batch.hours }); // a board closed is not summed up again by itself
  });

  /** One that the user had written in the browser. */
  app.put('/api/boards/:id/summaries/:kind', async (c) => {
    const b = boardRow(c);
    if (['calendar', 'personal'].includes(c.req.param('kind')) && b.personal_of !== c.get('user').id) throw fail(403, '본인의 내 작업에서만 개인 일정을 안내합니다.');
    const { facts, text, language } = await body(c, z.object({ facts: z.string().min(1).max(60_000), text: z.string().trim().min(1).max(10_000), language: z.enum(LANGUAGE_IDS).optional() }));
    batch.keep(c.get('user').id, b.id, kindOf(c.req.param('kind')), facts, text, language ?? resolveLanguage(null, [c.req.header('accept-language') ?? 'ko']));
    return c.json({ ok: true });
  });

  app.get('/api/summary-batch', (c) => {
    requireSuper(c);
    return c.json<{ hours: number; last: SummaryRun | null; progress: Progress | null }>({ hours: batch.hours, last: batch.last, progress: batch.progress });
  });

  app.patch('/api/summary-batch', async (c) => {
    requireSuper(c);
    const { hours } = await body(c, z.object({ hours: z.number().refine((h) => (HOURS as readonly number[]).includes(h)) }));
    batch.hours = hours;
    emit({ type: 'summaries' });
    return c.json({ ok: true });
  });

  app.post('/api/summary-batch/run', (c) => {
    requireSuper(c);
    void batch.run().then(() => emit({ type: 'summaries' }));
    emit({ type: 'summaries' });
    return c.json({ ok: true }, 202);
  });
}
