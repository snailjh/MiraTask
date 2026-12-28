import { z } from 'zod';
import { ANNOUNCEMENT_LEVELS, type Announcement } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';

/** The notice as it is kept, or null when there is none or its time is over. */
function current(x: Ctx): Announcement | null {
  const value = x.get<{ value: string }>("SELECT value FROM settings WHERE key = 'announcement'")?.value;
  if (!value) return null;
  try {
    const a = JSON.parse(value) as Announcement;
    return a.until && Date.parse(a.until) <= Date.now() ? null : a;
  } catch {
    return null;
  }
}

/** The notice for whoever asks: before the login only one meant for there too; after it, with whether they closed it. */
export function announcementFor(x: Ctx, userId: number | null): Announcement | undefined {
  const a = current(x);
  if (!a) return undefined;
  if (userId === null) return a.onLogin ? a : undefined;
  const seen = x.get<{ version: number }>('SELECT version FROM announcement_seen WHERE user_id = ?', userId)?.version;
  return { ...a, isClosed: seen === a.version };
}

/** The 슈퍼관리자 puts up one notice for everyone, changes it and takes it down; each person closes it for themselves. */
export function announcementRoutes(app: App, x: Ctx) {
  const { requireSuper, body, run, audit, emit, now } = x;

  app.put('/api/announcement', async (c) => {
    requireSuper(c);
    const p = await body(c, z.object({
      text: z.string().trim().min(1).max(500),
      level: z.enum(ANNOUNCEMENT_LEVELS),
      until: z.iso.datetime({ offset: true }).nullable(),
      onLogin: z.boolean(),
      marquee: z.boolean().default(false),
    }));
    if (p.until && Date.parse(p.until) <= Date.now()) throw fail(400, '끝나는 시각이 이미 지났습니다.');
    const before = current(x);
    // A new number for every change, so that whoever closed what it said before sees it again.
    const a: Announcement = { version: Math.max(Date.now(), (before?.version ?? 0) + 1), text: p.text, level: p.level, until: p.until, onLogin: p.onLogin, marquee: p.marquee, at: now() };
    run("INSERT INTO settings VALUES ('announcement', ?) ON CONFLICT DO UPDATE SET value = excluded.value", JSON.stringify(a));
    run("DELETE FROM content_translations WHERE kind = 'announcement'"); // of what it said before
    audit(c.get('user').id, 'announcement', null, `${before ? 'edit' : 'post'} ${p.text.slice(0, 100)}`);
    emit({ type: 'announcement' });
    return c.json(a);
  });

  app.delete('/api/announcement', (c) => {
    requireSuper(c);
    const before = current(x);
    run("DELETE FROM settings WHERE key = 'announcement'");
    run("DELETE FROM content_translations WHERE kind = 'announcement'");
    if (before) audit(c.get('user').id, 'announcement', null, `remove ${before.text.slice(0, 100)}`);
    emit({ type: 'announcement' });
    return c.json({ ok: true });
  });

  /** Closed by one person, on every computer of theirs, till it says something else. */
  app.post('/api/announcement/close', async (c) => {
    const { version } = await body(c, z.object({ version: z.number().int() }));
    const userId = c.get('user').id;
    run('INSERT INTO announcement_seen (user_id, version) VALUES (?, ?) ON CONFLICT DO UPDATE SET version = excluded.version', userId, version);
    emit({ type: 'account-settings', userId });
    return c.json({ ok: true });
  });
}
