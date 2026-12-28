import { z } from 'zod';
import { setCompanyHolidays } from '../../shared/holidays.ts';
import type { Holiday } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { CompanyHolidayRow } from '../rows.ts';
import { text } from '../schemas.ts';

/**
 * Days off of the company besides the public holidays. Steps of processes are not planned on them, as on weekends.
 * Dates that were planned before a day is added stay as they are.
 */
export function holidayRoutes(app: App, x: Ctx) {
  const { all, run, emit, body, requireAdmin } = x;

  const holidays = () => all<CompanyHolidayRow>('SELECT date, name FROM company_holidays ORDER BY date');
  const changed = () => {
    setCompanyHolidays(holidays());
    emit({ type: 'holidays' });
  };
  setCompanyHolidays(holidays());

  app.get('/api/holidays', (c) => c.json<Holiday[]>(holidays()));

  app.put('/api/holidays/:date', async (c) => {
    requireAdmin(c);
    const date = z.iso.date().safeParse(c.req.param('date')).data;
    if (!date) throw fail(400, '날짜 형식을 확인해 주세요.');
    const { name } = await body(c, z.object({ name: text(40) }));
    run('INSERT INTO company_holidays VALUES (?, ?) ON CONFLICT DO UPDATE SET name = excluded.name', date, name);
    changed();
    return c.json({ ok: true });
  });

  app.delete('/api/holidays/:date', (c) => {
    requireAdmin(c);
    run('DELETE FROM company_holidays WHERE date = ?', c.req.param('date'));
    changed();
    return c.json({ ok: true });
  });
}
