import { z } from 'zod';
import { isAdmin, isSuper, type SystemLink } from '../../shared/types.ts';
import { type App, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import type { LinkRow } from '../rows.ts';
import { text } from '../schemas.ts';

/** Where a link goes: a web address, and nothing a browser would run instead of open. */
const address = z
  .string()
  .trim()
  .max(2000)
  .refine((url) => /^https?:\/\/[^\s/]/i.test(url) && URL.canParse(url), 'http:// 나 https:// 로 시작하는 주소를 적어 주세요.');
const link = z.object({ name: text(40), url: address });

/**
 * Links to the other systems of the company, on the top bar. Each admin keeps their own, along the family tree: those
 * of a 슈퍼관리자 are for the whole team, those of a 서브관리자 for them and who they brought in. Who added a link changes
 * and deletes it, and so does any 슈퍼관리자, who sees them all. Who is from outside the team sees none.
 */
export function linkRoutes(app: App, x: Ctx) {
  const { all, get, run, insert, emit, body, requireAdmin, audit } = x;

  /** Who brought someone in, and who brought them in, up to the top. */
  const above = (userId: number) =>
    new Set(
      all<{ id: number }>(
        `WITH RECURSIVE up(id) AS (SELECT invited_by FROM users WHERE id = ? AND invited_by IS NOT NULL
           UNION SELECT u.invited_by FROM users u JOIN up ON u.id = up.id WHERE u.invited_by IS NOT NULL)
         SELECT id FROM up`,
        userId,
      ).map((r) => r.id),
    );
  const linkRow = (c: Parameters<typeof requireAdmin>[0]) => {
    const me = c.get('user');
    const found = get<LinkRow>('SELECT * FROM links WHERE id = ?', Number(c.req.param('id')));
    if (!found) throw fail(404, '링크를 찾을 수 없습니다. 지워졌을 수 있습니다.');
    if (found.owner_id !== me.id && !isSuper(me)) throw fail(403, '내가 등록한 링크만 고칠 수 있습니다.');
    return found;
  };

  app.get('/api/links', (c) => {
    const me = c.get('user');
    if (me.isGuest) return c.json<SystemLink[]>([]);
    const mine = above(me.id);
    const rows = all<LinkRow & { owner_name: string; owner_role: string }>(
      `SELECT l.*, u.name AS owner_name, u.role AS owner_role FROM links l JOIN users u ON u.id = l.owner_id
       ORDER BY u.role = 'super' DESC, u.id = ? DESC, u.name, l.position, l.id`,
      me.id,
    );
    return c.json<SystemLink[]>(
      rows
        .filter((r) => isSuper(me) || r.owner_role === 'super' || r.owner_id === me.id || mine.has(r.owner_id))
        .map((r) => ({
          id: r.id,
          name: r.name,
          url: r.url,
          ownerId: r.owner_id,
          ownerName: r.owner_name,
          isTeamWide: r.owner_role === 'super',
          canEdit: isAdmin(me) && (r.owner_id === me.id || isSuper(me)),
        })),
    );
  });

  app.post('/api/links', async (c) => {
    requireAdmin(c);
    const { name, url } = await body(c, link);
    const me = c.get('user');
    const last = get<{ position: number | null }>('SELECT MAX(position) AS position FROM links WHERE owner_id = ?', me.id)?.position ?? 0;
    const id = insert('INSERT INTO links (owner_id, name, url, position) VALUES (?, ?, ?, ?)', me.id, name, url, last + 1);
    audit(me.id, 'link-add', null, name);
    emit({ type: 'links' });
    return c.json({ id });
  });

  app.patch('/api/links/:id', async (c) => {
    requireAdmin(c);
    const { id } = linkRow(c);
    const { name, url } = await body(c, link);
    run('UPDATE links SET name = ?, url = ? WHERE id = ?', name, url, id);
    audit(c.get('user').id, 'link-edit', null, name);
    emit({ type: 'links' });
    return c.json({ ok: true });
  });

  app.delete('/api/links/:id', (c) => {
    requireAdmin(c);
    const { id, name } = linkRow(c);
    run('DELETE FROM links WHERE id = ?', id);
    audit(c.get('user').id, 'link-delete', null, name);
    emit({ type: 'links' });
    return c.json({ ok: true });
  });
}
