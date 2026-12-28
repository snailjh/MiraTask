import { z } from 'zod';
import type { Context } from 'hono';
import { type BoardMembers, type BoardRole, canManageBoardSharing, type GroupRole } from '../../shared/types.ts';
import { inGroupOf, memberOf } from '../access.ts';
import { type App, BOARD_GONE, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { BoardRow } from '../rows.ts';

/**
 * Who works on which board. A public one the whole team does, and whom its owners put in by name, as guests from
 * outside; a private one only those, and the people of the groups its owners put in. Whoever no longer works on a board is no longer given its cards.
 */
/**
 * Of a board, or of every board without one, the cards that are given to people who no longer work on it are given
 * to no one.
 */
export const letGoOf = (x: Pick<Ctx, 'run'>) => (boardId?: number) =>
  x.run(
    `UPDATE cards SET assignee_id = NULL WHERE assignee_id IS NOT NULL
     ${boardId ? 'AND board_id = ?' : ''}
     AND board_id IN (SELECT id FROM boards WHERE personal_of IS NULL)
     AND NOT ${memberOf('cards.board_id', 'cards.assignee_id')}`,
    ...(boardId ? [boardId] : []),
  );

export function memberRoutes(app: App, x: Ctx) {
  const { db, get, run, emit, body, row, owns } = x;
  const letGo = letGoOf(x);
  /** Who can see what has changed. */
  const changed = (boardId?: number) => {
    if (boardId) emit({ type: 'board', boardId });
    emit({ type: 'boards' });
  };

  // ---- Boards ----

  /** A board whose people the user may change: its owners, and the 슈퍼관리자, who runs every team board and so puts an owner back. */
  const runBoard = (c: Context<Env>): BoardRow => {
    const b = row(c, 'boards', BOARD_GONE);
    const me = c.get('user');
    if (b.personal_of) throw fail(400, '개인 보드에는 멤버를 넣을 수 없습니다.');
    if (!owns(b, me.id)) throw fail(403, '보드 오너만 멤버를 바꿀 수 있습니다.');
    if (!canManageBoardSharing({ createdBy: b.created_by, isPublic: !!b.is_public }, me)) {
      throw fail(403, '다른 사람이 만든 비공개 보드의 멤버 권한과 공개 범위는 변경할 수 없습니다.');
    }
    return b;
  };
  /** Whether the board still has an owner after this: by name, or a group that runs it and has someone in it. */
  const keepsOwner = (boardId: number) => {
    if (!get("SELECT 1 FROM board_members b JOIN users u ON u.id = b.user_id WHERE b.board_id = ? AND b.role = 'owner' AND u.active = 1", boardId)
      && !get(`SELECT 1 FROM board_groups bg JOIN team_group_members gm ON gm.group_id = bg.group_id JOIN users u ON u.id = gm.user_id
        WHERE bg.board_id = ? AND bg.role = 'owner' AND u.active = 1 AND u.guest = 0`, boardId)) {
      throw fail(400, '보드 오너가 한 명은 있어야 합니다. 다른 사람을 먼저 오너로 지정해 주세요.');
    }
  };
  app.put('/api/boards/:id/members/users/:userId', async (c) => {
    const b = runBoard(c);
    const { role } = await body(c, z.object({ role: z.enum(['owner', 'member', 'viewer']) }));
    const user = get('SELECT id FROM users WHERE id = ? AND active = 1', Number(c.req.param('userId')) || 0);
    if (!user) throw fail(404, '팀원을 찾을 수 없습니다.');
    tx(db, () => {
      run('INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (board_id, user_id) WHERE user_id IS NOT NULL DO UPDATE SET role = excluded.role', b.id, user.id, role);
      keepsOwner(b.id);
      // Who only looks at it now is given nothing there.
      letGo(b.id);
    });
    changed(b.id);
    return c.json({ ok: true });
  });

  app.delete('/api/boards/:id/members/users/:userId', (c) => {
    const b = runBoard(c);
    tx(db, () => {
      run('DELETE FROM board_members WHERE board_id = ? AND user_id = ?', b.id, Number(c.req.param('userId')) || 0);
      keepsOwner(b.id);
      letGo(b.id);
    });
    changed(b.id);
    return c.json({ ok: true });
  });

  /** A group, all of whose people then work on the board, or only look at it, and whoever joins it later. */
  app.put('/api/boards/:id/members/groups/:groupId', async (c) => {
    const b = runBoard(c);
    const { role } = await body(c, z.object({ role: z.enum(['owner', 'member', 'viewer']).default('member') }).nullable().transform((p) => p ?? { role: 'member' as const }));
    const group = get('SELECT id FROM team_groups WHERE id = ?', Number(c.req.param('groupId')) || 0);
    if (!group) throw fail(404, '그룹을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
    tx(db, () => {
      run('INSERT INTO board_groups (board_id, group_id, role) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role', b.id, group.id, role);
      keepsOwner(b.id);
      letGo(b.id);
    });
    changed(b.id);
    return c.json({ ok: true });
  });

  app.delete('/api/boards/:id/members/groups/:groupId', (c) => {
    const b = runBoard(c);
    tx(db, () => {
      run('DELETE FROM board_groups WHERE board_id = ? AND group_id = ?', b.id, Number(c.req.param('groupId')) || 0);
      keepsOwner(b.id);
      letGo(b.id);
    });
    changed(b.id);
    return c.json({ ok: true });
  });

  /**
   * Public or private. Who has its cards and would no longer see it is put in by name, so that nothing is taken from
   * anyone; its owners take them out after, if they mean to.
   */
  app.put('/api/boards/:id/public', async (c) => {
    const b = runBoard(c);
    const { isPublic } = await body(c, z.object({ isPublic: z.boolean() }));
    tx(db, () => {
      if (!isPublic) {
        run(
          `INSERT OR IGNORE INTO board_members (board_id, user_id, role)
           SELECT DISTINCT ?, assignee_id, 'member' FROM cards WHERE board_id = ? AND assignee_id IS NOT NULL
             AND assignee_id IN (SELECT id FROM users WHERE active = 1 AND is_agent = 0 AND role != 'super')
             AND assignee_id NOT IN (SELECT user_id FROM board_members WHERE board_id = ? AND user_id IS NOT NULL)
             AND NOT ${inGroupOf('?', 'assignee_id')}`,
          b.id, b.id, b.id, b.id,
        );
      }
      run('UPDATE boards SET is_public = ? WHERE id = ?', Number(isPublic), b.id);
      letGo(b.id);
    });
    changed(b.id);
    return c.json({ ok: true });
  });
}

/** Who works on a board, for its page. */
export function membersOf(x: Pick<Ctx, 'all'>, board: Pick<BoardRow, 'id' | 'personal_of' | 'is_public'>): BoardMembers {
  if (board.personal_of) return { people: [{ userId: board.personal_of, role: 'owner' }], groups: [], userIds: null };
  const rows = x.all('SELECT user_id, role FROM board_members WHERE board_id = ? AND user_id IS NOT NULL ORDER BY id', board.id);
  const people = rows.map((r) => ({ userId: r.user_id as number, role: r.role as BoardRole }));
  const groups = x.all('SELECT g.id, g.name, bg.role FROM board_groups bg JOIN team_groups g ON g.id = bg.group_id WHERE bg.board_id = ? ORDER BY g.name', board.id).map((g) => ({
    groupId: g.id as number,
    name: g.name as string,
    role: g.role as GroupRole,
    memberIds: x.all('SELECT m.user_id FROM team_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND u.guest = 0 ORDER BY m.user_id', g.id).map((r) => r.user_id as number),
  }));
  const team = board.is_public ? x.all('SELECT id FROM users WHERE guest = 0 AND is_agent = 0').map((r) => r.id as number) : [];
  // Who only looks at it is not given its cards.
  const working = [...people.filter((p) => p.role !== 'viewer').map((p) => p.userId), ...groups.filter((g) => g.role === 'member').flatMap((g) => g.memberIds), ...team];
  return { people, groups, userIds: [...new Set(working)] };
}
