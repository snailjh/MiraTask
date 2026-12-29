import type { Context } from 'hono';
import { type Core, CARD_GONE, COLUMN_GONE, FILE_GONE, LABEL_GONE, PARENT_GONE, PROCESS_GONE, VERSION_GONE, type Env, fail } from './core.ts';
import { type CardAct, may, mayOnPage, refusal } from '../shared/ownership.ts';
import type { BoardRow, CardRow, Tables } from './rows.ts';
import { type GroupRole, isAdmin, isSuper, type User } from '../shared/types.ts';

/**
 * For SQL: whether the user `user` is in a group that is in the board `board` as one of `roles`: one that runs it, one
 * that works on it, or one that only looks at it. By default those that work on it, running it or not. A guest brought
 * into one board is in no group; if one was made a guest after, the group no longer takes them anywhere.
 */
export const inGroupOf = (board: string, user: string, roles: readonly GroupRole[] = ['owner', 'member']) =>
  `EXISTS (SELECT 1 FROM board_groups bg JOIN team_group_members gm ON gm.group_id = bg.group_id JOIN users gu ON gu.id = gm.user_id
    WHERE bg.board_id = ${board} AND gm.user_id = ${user} AND gu.guest = 0 AND bg.role IN (${roles.map((r) => `'${r}'`).join(', ')}))`;
/**
 * For SQL: whether the user `user` looks at the board `board` without working on it: a 보기 전용 member, by name or by
 * a group. They see it and comment, and are given nothing there. Whoever also works on it does, as memberOf says.
 */
export const viewerOf = (board: string, user: string) =>
  `(EXISTS (SELECT 1 FROM board_members vm WHERE vm.board_id = ${board} AND vm.user_id = ${user} AND vm.role = 'viewer')
    OR ${inGroupOf(board, user, ['viewer'])})`;
/**
 * For SQL: whether the user `user` works on the board `board`, and so may be given its cards: they are in it by name or
 * by a group, as more than 보기 전용, or it is public and they are on the team, not a guest brought into one board. The AI's own account goes wherever it is called, and answers only about
 * where that was. A 슈퍼관리자 works on every team board; the own boards of people are kept apart from this where it is used.
 * The 시작하기 board of the tutorial is its owner's only.
 */
export const memberOf = (board: string, user: string) =>
  `(EXISTS (SELECT 1 FROM board_members bm WHERE bm.board_id = ${board} AND bm.user_id = ${user} AND bm.role IN ('owner', 'member'))
    OR ${inGroupOf(board, user)}
    OR EXISTS (SELECT 1 FROM boards pb, users pu WHERE pb.id = ${board} AND pb.is_public = 1 AND pb.personal_of IS NULL AND pu.id = ${user} AND pu.guest = 0)
    OR (EXISTS (SELECT 1 FROM users WHERE id = ${user} AND (is_agent = 1 OR role = 'super'))
      AND NOT EXISTS (SELECT 1 FROM boards tb WHERE tb.id = ${board} AND tb.tutorial_of IS NOT NULL)))`;
/**
 * For a query over boards `b`: the ones the user sees, which are their own, those they work on and those they look at.
 * One `?`, the user. Of the own boards of others only what was given to them, which givenTo says.
 */
export const seenBoard = (b: string) =>
  `EXISTS (SELECT 1 FROM (SELECT ? AS me) m WHERE ${b}.personal_of = m.me OR (${b}.personal_of IS NULL AND (${memberOf(`${b}.id`, 'm.me')} OR ${viewerOf(`${b}.id`, 'm.me')})))`;
/**
 * For a query over cards `c` on the own board of someone else: what the user sees there. That is what was given to
 * them, its subtasks, and the card it is part of, as accessTo says of one card.
 */
export const givenTo = (userId: number) => ({
  sql: '(c.assignee_id = ? OR c.parent_id IN (SELECT id FROM cards WHERE assignee_id = ?) OR c.id IN (SELECT parent_id FROM cards WHERE assignee_id = ?))',
  args: [userId, userId, userId],
});
/** For a query over cards `c`: all that the user sees, on any board. */
export const seenCards = (userId: number) => ({
  sql: `(EXISTS (SELECT 1 FROM boards sb WHERE sb.id = c.board_id AND ${seenBoard('sb')}) OR ((SELECT personal_of FROM boards WHERE id = c.board_id) IS NOT NULL AND ${givenTo(userId).sql}))`,
  args: [userId, ...givenTo(userId).args],
});

/**
 * For a query over users `u`: those whom the user knows of. Themselves and the AI; the team, if they are on it; who is
 * in a board they work on, by name or by a group; and who wrote, has or commented on a card they see. Admins and the AI know everyone. So a
 * guest brought into one board only does not see the whole team.
 */
export const seenPeople = (userId: number) => {
  const cards = seenCards(userId);
  return {
    sql: `(EXISTS (SELECT 1 FROM users me WHERE me.id = ? AND (me.role IN ('admin', 'super') OR me.is_agent = 1))
      OR u.id = ? OR u.is_agent = 1
      OR (u.guest = 0 AND EXISTS (SELECT 1 FROM users me WHERE me.id = ? AND me.guest = 0))
      OR u.id IN (SELECT bm.user_id FROM board_members bm JOIN boards b ON b.id = bm.board_id WHERE bm.user_id IS NOT NULL AND ${seenBoard('b')})
      OR u.id IN (SELECT gm.user_id FROM board_groups bg JOIN team_group_members gm ON gm.group_id = bg.group_id JOIN boards b ON b.id = bg.board_id WHERE ${seenBoard('b')})
      OR u.id IN (SELECT c.created_by FROM cards c WHERE ${cards.sql} UNION SELECT c.assignee_id FROM cards c WHERE ${cards.sql})
      OR u.id IN (SELECT cm.user_id FROM comments cm JOIN cards c ON c.id = cm.card_id WHERE ${cards.sql}))`,
    args: [userId, userId, userId, userId, userId, ...cards.args, ...cards.args, ...cards.args],
  };
};

/** Who may see and change what: every check of that is here. */
export function makeAccess(x: Core) {
  const { get, rowOf, row } = x;

  /** Whether the user sees a board: their own, or one they work on or look at. Not the own board of someone else. */
  const seesBoard = (boardId: number, userId: number) => !!get(`SELECT 1 FROM boards b WHERE b.id = ? AND ${seenBoard('b')}`, boardId, userId);
  /**
   * Whether the user only looks at a team board: they see it, as a 보기 전용 member, and work on nothing there. On it
   * they see and comment, and make, change and are given nothing.
   */
  const viewsOnly = (boardId: number, userId: number) =>
    !!get(`SELECT 1 FROM boards b, (SELECT ? AS me) m WHERE b.id = ? AND b.personal_of IS NULL AND (b.closed_at IS NOT NULL OR b.manual IS NOT NULL OR (NOT ${memberOf('b.id', 'm.me')} AND ${viewerOf('b.id', 'm.me')}))`, userId, boardId);
  /** Whether a board was closed, its work over: everyone only looks at it then, its owners too, and nobody comments. */
  const isClosed = (boardId: number) => !!rowOf('boards', boardId)?.closed_at;
  const CLOSED = '종료된 보드라 바꿀 수 없습니다. 보드 오너가 다시 열면 고칠 수 있습니다.';
  /**
   * Whether a board is the manual of Mira Task, which the server writes again with each version that changes it: so
   * nobody changes it, a 슈퍼관리자 neither, nor comments on it, and nobody runs it.
   */
  const isManual = (boardId: number) => !!rowOf('boards', boardId)?.manual;
  const MANUAL = 'Mira Task 사용법은 새 버전이 나올 때마다 다시 쓰이므로 고칠 수 없습니다. 팀의 안내는 다른 문서 보드에 써 주세요.';
  /** Why the user only looks at a board. */
  const lookOnly = (boardId: number) => (isManual(boardId) ? MANUAL : isClosed(boardId) ? CLOSED : VIEW_ONLY);
  const VIEW_ONLY = '보기 전용 멤버는 보고 댓글만 달 수 있습니다. 보드 오너에게 멤버로 바꿔 달라고 하세요.';
  /**
   * Why a board does not open, which the page says as it goes back to the user's own board: it was deleted, or the
   * user is no longer in it. The 시작하기 board of someone else is not there for anyone.
   */
  const deleted = () => fail(404, '보드가 삭제되었습니다.');
  const shut = () => fail(404, '이 보드를 볼 권한이 없습니다. 필요하면 보드 오너에게 멤버로 넣어 달라고 하세요.');
  /**
   * A board the user works on, or the own board of someone, which is looked at as isPrivate says: only by who was given
   * something on it, as no more of it is theirs to see, not even whose it is.
   */
  const boardRow = (c: Context<Env>) => {
    const b = rowOf('boards', Number(c.req.param('id')) || 0);
    if (!b) throw deleted();
    const me = c.get('user').id;
    if (!b.personal_of && !seesBoard(b.id, me)) throw b.tutorial_of ? deleted() : shut();
    if (b.personal_of && b.personal_of !== me && !get(`SELECT 1 FROM cards c WHERE c.board_id = ? AND ${givenTo(me).sql} LIMIT 1`, b.id, ...givenTo(me).args)) throw shut();
    return b;
  };
  /** A 슈퍼관리자, who may do anything on a team board. */
  const isSuperId = (userId: number) => !!get("SELECT 1 FROM users WHERE id = ? AND role = 'super' AND active = 1", userId);
  /**
   * Whether the user looks after someone's account: a 슈퍼관리자 everyone's, a 서브관리자 theirs and of those below
   * them in the family tree, whom they brought in.
   */
  const looksAfter = (me: User, userId: number) =>
    isSuper(me) ||
    (isAdmin(me) && (me.id === userId || !!get(
      `WITH RECURSIVE below(id) AS (SELECT id FROM users WHERE invited_by = ? UNION SELECT u.id FROM users u JOIN below ON u.invited_by = below.id)
       SELECT 1 FROM below WHERE id = ?`,
      me.id, userId,
    )));
  /**
   * Whether the user runs a board: puts people in, renames it, changes its columns and guide, deletes it. Their own
   * board is theirs, and a 슈퍼관리자 runs every team board. An owner does by name, or by a group that is its owner.
   */
  const owns = (board: Pick<BoardRow, 'id' | 'personal_of'>, userId: number) =>
    isManual(board.id) ? false
    : board.personal_of
      ? board.personal_of === userId
      : isSuperId(userId) || !!get("SELECT 1 FROM board_members WHERE board_id = ? AND user_id = ? AND role = 'owner'", board.id, userId)
        || !!get(`SELECT 1 WHERE ${inGroupOf('?', '?', ['owner'])}`, board.id, userId);
  const isPrivate = (board: Pick<BoardRow, 'personal_of'>, c: Context<Env>) => !!board.personal_of && board.personal_of !== c.get('user').id;
  /** A board that the user may change: any one but the own board of someone else. */
  const openBoardRow = (c: Context<Env>) => {
    const b = boardRow(c);
    if (isPrivate(b, c)) throw fail(403, '다른 사람의 개인 보드입니다.');
    return b;
  };
  /** A board that the user works on, to change what is on it, such as its labels: not one they only look at. */
  const workBoardRow = (c: Context<Env>) => {
    const b = openBoardRow(c);
    if (viewsOnly(b.id, c.get('user').id)) throw fail(403, lookOnly(b.id));
    return b;
  };
  /** A board that the user runs, as `owns` says. */
  const ownBoardRow = (c: Context<Env>) => {
    const b = openBoardRow(c);
    if (!owns(b, c.get('user').id)) throw fail(403, '보드 오너만 할 수 있습니다.');
    return b;
  };
  /** A column or a label, of a board that the user may change. */
  const partRow = <T extends 'columns' | 'labels'>(c: Context<Env>, table: T, gone: string): Tables[T] => {
    const part = row(c, table, gone);
    const board = rowOf('boards', part.board_id)!;
    if (!board.personal_of && !seesBoard(board.id, c.get('user').id)) throw fail(404, gone);
    if (isPrivate(board, c)) throw fail(403, '다른 사람의 개인 보드입니다.');
    return part;
  };
  const columnRow = (c: Context<Env>) => partRow(c, 'columns', COLUMN_GONE);
  /** A label, of a board that the user works on, as workBoardRow says: not one they only look at, nor a closed one. */
  const labelRow = (c: Context<Env>) => {
    const l = partRow(c, 'labels', LABEL_GONE);
    if (viewsOnly(l.board_id, c.get('user').id)) throw fail(403, lookOnly(l.board_id));
    return l;
  };

  const held = (card: Pick<CardRow, 'assignee_id' | 'created_by'>) => ({ assigneeId: card.assignee_id, createdBy: card.created_by });
  const isGivenTo = (id: number | null, userId: number) => id !== null && !!get('SELECT 1 FROM cards WHERE id = ? AND assignee_id = ?', id, userId);
  /**
   * Whether the user sees a card. On the own board of someone else only what was given to them, its subtasks, and the
   * card it is part of. On other boards all.
   */
  function sees(card: Pick<CardRow, 'id' | 'board_id' | 'parent_id' | 'assignee_id'>, userId: number): boolean {
    const { personal_of: owner } = rowOf('boards', card.board_id)!;
    if (!owner) return seesBoard(card.board_id, userId);
    if (owner === userId) return true;
    return card.assignee_id === userId || isGivenTo(card.parent_id, userId) || !!get('SELECT 1 FROM cards WHERE parent_id = ? AND assignee_id = ?', card.id, userId);
  }
  /** Whether the user may do `act` with a card, as shared/ownership.ts says. A 슈퍼관리자 may anything on a team board. */
  /** A mission of the tutorial: read, and changed only by the tutorial itself. */
  const isMission = (card: CardRow) => !!get('SELECT 1 FROM missions WHERE card_id = ?', card.id);
  function mayDo(act: CardAct, card: CardRow, userId: number): boolean {
    if (act !== 'see' && isMission(card)) return false;
    if (act !== 'see' && viewsOnly(card.board_id, userId)) return false;
    const board = rowOf('boards', card.board_id)!;
    if (board.kind === 'docs') return mayOnPage(act, held(card), userId, owns(board, userId), isSuperId(userId));
    const { personal_of: owner } = board;
    const parent = card.parent_id === null ? null : rowOf('cards', card.parent_id);
    return may(act, held(card), parent && held(parent), userId, !!owner && owner !== userId, isSuperId(userId));
  }
  /** A card that the user may see, and `act` on. One they may not see is not there for them. */
  function allowed(card: CardRow | undefined, c: Context<Env>, act: CardAct, gone = CARD_GONE): CardRow {
    const userId = c.get('user').id;
    if (!card || !sees(card, userId)) throw fail(404, gone);
    if (!mayDo(act, card, userId)) {
      throw fail(403, isManual(card.board_id) ? MANUAL : rowOf('boards', card.board_id)!.kind === 'docs' ? (act === 'assign' ? '문서 페이지에는 담당자가 없습니다.' : '페이지를 만든 사람이나 보드 오너만 할 수 있습니다.') : act !== 'see' && isMission(card) ? '튜토리얼 미션 카드는 고칠 수 없습니다.' : viewsOnly(card.board_id, userId) ? lookOnly(card.board_id) : refusal(act, held(card), isPrivate(rowOf('boards', card.board_id)!, c)));
    }
    return card;
  }
  const cardRow = (c: Context<Env>, act: CardAct = 'work') =>
    allowed(rowOf('cards', Number(c.req.param('id')) || 0), c, act);
  const cardOf = (child: { card_id: number }) => rowOf('cards', child.card_id)!;
  /**
   * Where the user may add a card: as a subtask, to a card they work on; else on any board but the own board of
   * someone else.
   */
  function mayAddTo(board: BoardRow, parentId: number | null | undefined, c: Context<Env>) {
    if (viewsOnly(board.id, c.get('user').id)) throw fail(403, lookOnly(board.id));
    if (!parentId) {
      if (isPrivate(board, c)) throw fail(403, '다른 사람의 개인 보드입니다.');
      return;
    }
    const parent = get<CardRow>('SELECT * FROM cards WHERE id = ? AND board_id = ?', parentId, board.id);
    allowed(parent, c, 'work', PARENT_GONE);
  }
  /** A board that the user can see, or undefined. */
  const seenBoardRow = (id: number, c: Context<Env>) => get<BoardRow>(`SELECT * FROM boards b WHERE b.id = ? AND ${seenBoard('b')}`, id, c.get('user').id);
  /** Whether someone may act as an admin: one who has set up the code from an app, where admins have to. */
  const actsAsAdmin = (me: User) => isAdmin(me) && (me.hasOtp || get("SELECT value FROM settings WHERE key = 'adminOtp'")?.value !== '1');
  /** For the people and the work of the team: 관리자 and 슈퍼관리자. */
  const requireAdmin = (c: Context<Env>) => {
    const me = c.get('user');
    if (!isAdmin(me)) throw fail(403, '관리자만 할 수 있습니다.');
    if (!actsAsAdmin(me)) throw fail(403, '관리자는 2단계 인증을 켜야 관리 기능을 쓸 수 있습니다. 내 계정 → 보안에서 켜 주세요.');
  };
  /** For the settings of the system, and for who is an admin: 슈퍼관리자 only. */
  const requireSuper = (c: Context<Env>) => {
    requireAdmin(c);
    if (!isSuper(c.get('user'))) throw fail(403, '슈퍼관리자만 할 수 있습니다.');
  };
  const processRow = (c: Context) => row(c, 'processes', PROCESS_GONE);
  /** A process template that the user made, and so may change. */
  const ownProcessRow = (c: Context<Env>) => {
    const process = processRow(c);
    if (process.created_by !== c.get('user').id && !isSuper(c.get('user'))) throw fail(403, '프로세스 틀은 만든 사람만 고칠 수 있습니다.');
    return process;
  };
  /** A board made from a process: only its owners change how its steps go. */
  const ownRunBoardRow = (c: Context<Env>) => {
    const b = openBoardRow(c);
    if (!owns(b, c.get('user').id)) throw fail(403, '프로세스의 흐름은 보드 오너만 고칠 수 있습니다.');
    if (isClosed(b.id)) throw fail(403, CLOSED);
    return b;
  };
  const versionRow = (c: Context<Env>, act: CardAct) => {
    const version = rowOf('card_versions', Number(c.req.param('id')) || 0);
    allowed(version && cardOf(version), c, act, VERSION_GONE);
    return version!;
  };
  const fileRow = (c: Context<Env>, act: CardAct) => {
    const f = rowOf('files', c.req.param('id') ?? '');
    allowed(f && cardOf(f), c, act, FILE_GONE);
    return f!;
  };

  return { actsAsAdmin, isSuperId, looksAfter, requireSuper, boardRow, seesBoard, viewsOnly, lookOnly, isClosed, CLOSED, isManual, MANUAL, workBoardRow, owns, ownBoardRow, isPrivate, openBoardRow, partRow, columnRow, labelRow, sees, mayDo, allowed, cardRow, cardOf, mayAddTo, seenBoardRow, requireAdmin, processRow, ownProcessRow, ownRunBoardRow, versionRow, fileRow };
}
export type AccessTools = ReturnType<typeof makeAccess>;
