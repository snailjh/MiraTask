import { z } from 'zod';
import { ANNOUNCEMENT_LEVELS, type Announcement, MAX_ANNOUNCEMENTS } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';

interface Row { id: number; version: number; text: string; level: Announcement['level']; until: string | null; on_login: number; marquee: number; at: string; source: 'person' | 'release' }

const toAnnouncement = (r: Row): Announcement => ({
  id: r.id, version: r.version, text: r.text, level: r.level, until: r.until, onLogin: !!r.on_login, marquee: !!r.marquee, at: r.at,
  ...(r.source === 'release' && { isRelease: true }),
});

/** The most pressing first, and of one kind the newest. */
const ORDER = "CASE level WHEN 'urgent' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, version DESC";

/** The notices up now: those whose time is over are gone. */
export function currentAnnouncements(x: Pick<Ctx, 'all' | 'run'>): Announcement[] {
  x.run('DELETE FROM announcements WHERE until IS NOT NULL AND until <= ?', new Date().toISOString());
  return x.all<Row>(`SELECT * FROM announcements ORDER BY ${ORDER}`).map(toAnnouncement);
}

/** The notices for whoever asks: before the login only those meant for there too; after it, with whether they closed each. */
export function announcementsFor(x: Pick<Ctx, 'all' | 'run'>, userId: number | null): Announcement[] {
  const up = currentAnnouncements(x);
  if (userId === null) return up.filter((a) => a.onLogin);
  const closed = new Map(x.all<{ announcement_id: number; version: number }>('SELECT announcement_id, version FROM announcement_closed WHERE user_id = ?', userId).map((r) => [r.announcement_id, r.version]));
  return up.map((a) => ({ ...a, isClosed: closed.get(a.id) === a.version }));
}

/** A number for every change that is above any before, so that whoever closed what it said before sees it again. */
const nextVersion = (x: Pick<Ctx, 'get'>) => Math.max(Date.now(), (x.get<{ v: number | null }>('SELECT MAX(version) AS v FROM announcements')?.v ?? 0) + 1);

/**
 * Puts up the notes of a new version, in place of those of the version before, where fewer than MAX_ANNOUNCEMENTS notices
 * of people are up. Returns whether it went up.
 */
export function putReleaseNotice(x: Pick<Ctx, 'all' | 'get' | 'run' | 'emit'>, text: string, until: string): boolean {
  const old = x.all<{ id: number; version: number }>("SELECT id, version FROM announcements WHERE source = 'release'");
  for (const o of old) forget(x, o);
  const people = currentAnnouncements(x).length;
  const fits = people < MAX_ANNOUNCEMENTS;
  if (fits) {
    x.run("INSERT INTO announcements (version, text, level, until, on_login, marquee, at, source) VALUES (?, ?, 'info', ?, 0, 0, ?, 'release')", nextVersion(x), text.slice(0, 500), until, new Date().toISOString());
  }
  if (fits || old.length) x.emit({ type: 'announcement' });
  return fits;
}

/** Takes a notice down, with what was translated of it. */
function forget(x: Pick<Ctx, 'run'>, a: { id: number; version: number }) {
  x.run('DELETE FROM announcements WHERE id = ?', a.id);
  x.run("DELETE FROM content_translations WHERE kind = 'announcement' AND resource_id = ?", a.version);
}

const Notice = z.object({
  text: z.string().trim().min(1).max(500),
  level: z.enum(ANNOUNCEMENT_LEVELS),
  until: z.iso.datetime({ offset: true }).nullable(),
  onLogin: z.boolean(),
  marquee: z.boolean().default(false),
});

/**
 * The 슈퍼관리자 puts up to MAX_ANNOUNCEMENTS notices up for everyone, changes them and takes them down; each person closes
 * each for themselves. The notes of a new version give way to a notice of a person.
 */
export function announcementRoutes(app: App, x: Ctx) {
  const { requireSuper, body, run, get, audit, emit, now } = x;
  const rowOf = (c: { req: { param: (name: string) => string } }) => {
    const r = get<Row>('SELECT * FROM announcements WHERE id = ?', Number(c.req.param('id')));
    if (!r || (r.until && Date.parse(r.until) <= Date.now())) throw fail(404, '공지를 찾을 수 없습니다.');
    return r;
  };
  const check = (p: z.infer<typeof Notice>) => {
    if (p.until && Date.parse(p.until) <= Date.now()) throw fail(400, '끝나는 시각이 이미 지났습니다.');
  };

  app.post('/api/announcements', async (c) => {
    requireSuper(c);
    const p = await body(c, Notice);
    check(p);
    const up = currentAnnouncements(x);
    const release = up.find((a) => a.isRelease);
    if (up.length >= MAX_ANNOUNCEMENTS) {
      if (!release) throw fail(409, '공지는 세 개까지 올릴 수 있습니다. 하나를 내린 뒤 올려 주세요.');
      forget(x, release);
    }
    const id = Number(run('INSERT INTO announcements (version, text, level, until, on_login, marquee, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      nextVersion(x), p.text, p.level, p.until, p.onLogin ? 1 : 0, p.marquee ? 1 : 0, now()).lastInsertRowid);
    audit(c.get('user').id, 'announcement', null, `post ${p.text.slice(0, 100)}`);
    emit({ type: 'announcement' });
    return c.json(toAnnouncement(get<Row>('SELECT * FROM announcements WHERE id = ?', id)!), 201);
  });

  app.put('/api/announcements/:id', async (c) => {
    requireSuper(c);
    const before = rowOf(c);
    const p = await body(c, Notice);
    check(p);
    run("DELETE FROM content_translations WHERE kind = 'announcement' AND resource_id = ?", before.version); // of what it said before
    // Changed by a person, it is theirs: the notes of a version that someone rewrote are not replaced by the next.
    run("UPDATE announcements SET version = ?, text = ?, level = ?, until = ?, on_login = ?, marquee = ?, at = ?, source = 'person' WHERE id = ?",
      nextVersion(x), p.text, p.level, p.until, p.onLogin ? 1 : 0, p.marquee ? 1 : 0, now(), before.id);
    audit(c.get('user').id, 'announcement', null, `edit ${p.text.slice(0, 100)}`);
    emit({ type: 'announcement' });
    return c.json(toAnnouncement(get<Row>('SELECT * FROM announcements WHERE id = ?', before.id)!));
  });

  app.delete('/api/announcements/:id', (c) => {
    requireSuper(c);
    const before = rowOf(c);
    forget(x, before);
    audit(c.get('user').id, 'announcement', null, `remove ${before.text.slice(0, 100)}`);
    emit({ type: 'announcement' });
    return c.json({ ok: true });
  });

  /** Closed by one person, on every computer of theirs, till it says something else. */
  app.post('/api/announcements/:id/close', async (c) => {
    const { version } = await body(c, z.object({ version: z.number().int() }));
    const userId = c.get('user').id;
    const a = rowOf(c);
    run('INSERT INTO announcement_closed (user_id, announcement_id, version) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET version = excluded.version', userId, a.id, version);
    emit({ type: 'account-settings', userId });
    return c.json({ ok: true });
  });
}
