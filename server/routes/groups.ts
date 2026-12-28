import { z } from 'zod';
import type { Context } from 'hono';
import { type Group, isSuper } from '../../shared/types.ts';
import { seenBoard } from '../access.ts';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { GroupRow } from '../rows.ts';
import { text } from '../schemas.ts';
import { letGoOf } from './members.ts';

/**
 * Groups of people on the team, which the owners of a board put in it at once. 서브관리자 and 슈퍼관리자 make them;
 * who made one, and the 슈퍼관리자, change it. Whoever is on the team may be in one, but not a guest from outside, who
 * works on the one board they were brought into only.
 */
export function groupRoutes(app: App, x: Ctx) {
  const { db, get, all, run, insert, emit, now, audit, body, requireAdmin } = x;
  const letGo = letGoOf(x);

  /** Who can see what has changed: the groups, and the boards they are in, of which who works on them. */
  const changed = () => {
    emit({ type: 'groups' });
    emit({ type: 'boards' });
  };
  const boardsOf = (groupId: number) => all('SELECT board_id FROM board_groups WHERE group_id = ?', groupId).map((r) => r.board_id as number);
  /** Of every board it is in, the cards of who no longer works on it are given to no one. */
  const letGoAll = (boardIds: number[]) => {
    for (const id of boardIds) letGo(id);
    for (const boardId of boardIds) emit({ type: 'board', boardId });
  };

  /** A group the user may change: one they made, or any one for the 슈퍼관리자. */
  const ownGroup = (c: Context<Env>): GroupRow => {
    requireAdmin(c);
    const g = get<GroupRow>('SELECT * FROM team_groups WHERE id = ?', Number(c.req.param('id')) || 0);
    if (!g) throw fail(404, '그룹을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
    const me = c.get('user');
    if (g.created_by !== me.id && !isSuper(me)) throw fail(403, '그룹은 만든 사람과 슈퍼관리자만 고칠 수 있습니다.');
    return g;
  };

  /** For the team, not for a guest from outside, who sees the groups of their board on it. */
  app.get('/api/groups', (c) => {
    const me = c.get('user');
    if (me.isGuest) return c.json<Group[]>([]);
    const members = new Map<number, number[]>();
    for (const r of all('SELECT m.group_id, m.user_id FROM team_group_members m JOIN users u ON u.id = m.user_id WHERE u.guest = 0 ORDER BY m.user_id')) {
      members.set(r.group_id as number, [...(members.get(r.group_id as number) ?? []), r.user_id as number]);
    }
    const boards = new Map<number, number[]>();
    for (const r of all(`SELECT bg.group_id, bg.board_id FROM board_groups bg JOIN boards b ON b.id = bg.board_id WHERE ${seenBoard('b')} ORDER BY b.name`, me.id)) {
      boards.set(r.group_id as number, [...(boards.get(r.group_id as number) ?? []), r.board_id as number]);
    }
    return c.json<Group[]>(
      all<GroupRow>('SELECT * FROM team_groups ORDER BY name').map((g) => ({
        id: g.id,
        name: g.name,
        createdBy: g.created_by,
        memberIds: members.get(g.id) ?? [],
        boardIds: boards.get(g.id) ?? [],
        mayEdit: (me.role === 'admin' && g.created_by === me.id) || isSuper(me),
      })),
    );
  });

  app.post('/api/groups', async (c) => {
    requireAdmin(c);
    const { name } = await body(c, z.object({ name: text(40) }));
    const me = c.get('user');
    if (get('SELECT 1 FROM team_groups WHERE name = ?', name)) throw fail(409, '같은 이름의 그룹이 이미 있습니다.');
    const id = insert('INSERT INTO team_groups (name, created_by, created_at) VALUES (?, ?, ?)', name, me.id, now());
    audit(me.id, 'group-add', null, name);
    changed();
    return c.json({ id }, 201);
  });

  app.patch('/api/groups/:id', async (c) => {
    const g = ownGroup(c);
    const { name } = await body(c, z.object({ name: text(40) }));
    if (name === g.name) return c.json({ ok: true });
    if (get('SELECT 1 FROM team_groups WHERE name = ? AND id != ?', name, g.id)) throw fail(409, '같은 이름의 그룹이 이미 있습니다.');
    run('UPDATE team_groups SET name = ? WHERE id = ?', name, g.id);
    audit(c.get('user').id, 'group-rename', null, `${g.name} → ${name}`);
    changed();
    return c.json({ ok: true });
  });

  app.delete('/api/groups/:id', (c) => {
    const g = ownGroup(c);
    const boardIds = boardsOf(g.id);
    tx(db, () => {
      run('DELETE FROM team_groups WHERE id = ?', g.id);
      letGoAll(boardIds);
    });
    audit(c.get('user').id, 'group-delete', null, g.name);
    changed();
    return c.json({ ok: true });
  });

  app.put('/api/groups/:id/users/:userId', (c) => {
    const g = ownGroup(c);
    const user = get('SELECT id, guest FROM users WHERE id = ? AND active = 1 AND is_agent = 0', Number(c.req.param('userId')) || 0);
    if (!user) throw fail(404, '팀원을 찾을 수 없습니다.');
    if (user.guest) throw fail(400, '외부 사용자는 그룹에 넣을 수 없습니다. 보드에 이름으로 넣어 주세요.');
    run('INSERT OR IGNORE INTO team_group_members (group_id, user_id) VALUES (?, ?)', g.id, user.id);
    for (const boardId of boardsOf(g.id)) emit({ type: 'board', boardId });
    changed();
    return c.json({ ok: true });
  });

  app.delete('/api/groups/:id/users/:userId', (c) => {
    const g = ownGroup(c);
    tx(db, () => {
      run('DELETE FROM team_group_members WHERE group_id = ? AND user_id = ?', g.id, Number(c.req.param('userId')) || 0);
      letGoAll(boardsOf(g.id));
    });
    changed();
    return c.json({ ok: true });
  });
}
