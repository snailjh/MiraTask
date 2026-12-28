import { isAdmin, type Role } from '../shared/types.ts';
import type { RichNode } from '../shared/richText.ts';
import { type Mission, type MissionKey, MISSIONS, TUTORIAL_BOARD, type Tutorial } from '../shared/tutorial.ts';
import type { Ctx } from './ctx.ts';
import { tx } from './db.ts';
import type { MissionRow } from './rows.ts';

/** Whether who joins from now on is given a tutorial. Tests that are not about it say not. */
export const givesTutorial = () => process.env.TUTORIAL !== 'off';

/** What a mission card says: the steps, and that it is done by itself. */
const bodyOf = (m: Mission): RichNode => ({
  type: 'doc',
  content: [
    { type: 'orderedList', content: m.steps.map((s) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] })) },
    { type: 'paragraph', content: [{ type: 'text', text: m.byClick ? '깜빡이는 곳을 누르면 이 미션은 끝납니다.' : '해내면 이 카드가 저절로 완료로 옮겨지고, 다음 미션이 깜빡입니다.' }] },
  ],
});

/**
 * The tutorial: a 시작하기 board for each who has one, which only they see, with a card for each mission. What was
 * made there for practice tells which are done; those that leave nothing behind are told by the page.
 */
export function makeTutorial(x: Ctx) {
  const { db, get, all, run, insert, emit, now, addBoard, updateCard, columnsOf, lastPlace, noteWork, touch } = x;

  const boardOf = (userId: number) => get<{ id: number }>('SELECT id FROM boards WHERE tutorial_of = ?', userId)?.id ?? null;
  const missionsFor = (role: Role) => MISSIONS.filter((m) => !m.forAdmins || isAdmin({ role }));

  /** The missions of the user, in their order. */
  const missionsOf = (userId: number) => {
    const order = (key: string) => MISSIONS.findIndex((m) => m.key === key);
    return all<MissionRow>('SELECT * FROM missions WHERE user_id = ?', userId).filter((m) => x.llm.enabled !== false || m.key !== 'ai').sort((a, b) => order(a.key) - order(b.key));
  };

  /** Makes the board, the first time it is needed, with the card of the first mission. */
  function ensure(userId: number) {
    const user = get<{ tutorial: string | null; role: Role }>('SELECT tutorial, role FROM users WHERE id = ?', userId);
    if (user?.tutorial !== 'on' || boardOf(userId) !== null) return;
    tx(db, () => {
      const boardId = addBoard(TUTORIAL_BOARD, userId, false, false);
      run('UPDATE boards SET tutorial_of = ? WHERE id = ?', userId, boardId);
      for (const m of missionsFor(user.role)) run('INSERT OR REPLACE INTO missions (user_id, key, card_id, done_at) VALUES (?, ?, NULL, NULL)', userId, m.key);
      advance(userId, boardId);
    });
  }

  /**
   * Puts the card of the next mission at the top of the first column, one at a time, so that what was made for
   * practice stays in sight beside it.
   */
  function advance(userId: number, boardId: number) {
    const missions = missionsOf(userId);
    const next = missions.find((m) => !m.done_at);
    if (!next || next.card_id !== null) return;
    const m = MISSIONS.find((k) => k.key === next.key)!;
    const [first] = columnsOf(boardId);
    const { next_number: number } = get('UPDATE boards SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS next_number', boardId)!;
    run('UPDATE cards SET position = position + 1 WHERE column_id = ? AND parent_id IS NULL', first.id);
    const id = insert(
      'INSERT INTO cards (board_id, column_id, number, title, position, created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      boardId, first.id, number, `미션 ${missions.indexOf(next) + 1}. ${m.title}`, userId, now(),
    );
    updateCard(id, boardId, { description: bodyOf(m), assigneeId: userId }, userId);
    run('UPDATE missions SET card_id = ? WHERE user_id = ? AND key = ?', id, userId, m.key);
    return true;
  }

  /** Whether what was made for practice shows a mission done. */
  function isDone(key: MissionKey, userId: number, boardId: number): boolean {
    // On the board, the cards that are not missions.
    const practice = `c.board_id = ${boardId} AND c.id NOT IN (SELECT card_id FROM missions WHERE user_id = ${userId} AND card_id IS NOT NULL)`;
    const has = (sql: string) => !!get(sql);
    switch (key) {
      case 'card':
        return has(`SELECT 1 FROM cards c WHERE ${practice} AND c.parent_id IS NULL`);
      case 'details':
        return has(`SELECT 1 FROM cards c WHERE ${practice} AND c.due_date IS NOT NULL AND trim(c.body_text) <> ''`);
      case 'priority':
        return has(`SELECT 1 FROM cards c WHERE ${practice} AND c.priority IN ('high', 'urgent')`);
      case 'subtasks':
        return has(`SELECT 1 FROM cards c WHERE ${practice} AND c.parent_id IS NULL AND (SELECT COUNT(*) FROM cards s WHERE s.parent_id = c.id) >= 2`);
      case 'move':
        return has(
          `SELECT 1 FROM cards c JOIN columns k ON k.id = c.column_id WHERE ${practice} AND c.parent_id IS NULL AND k.is_done = 0
           AND k.position > (SELECT MIN(position) FROM columns WHERE board_id = ${boardId})`,
        );
      case 'comment':
        return has(`SELECT 1 FROM comments m JOIN cards c ON c.id = m.card_id WHERE c.board_id = ${boardId} AND m.user_id = ${userId}`);
      case 'file':
        return has(`SELECT 1 FROM files f JOIN cards c ON c.id = f.card_id WHERE c.board_id = ${boardId}`);
      case 'board':
        return has(`SELECT 1 FROM boards WHERE created_by = ${userId} AND personal_of IS NULL AND tutorial_of IS NULL`);
      case 'invite':
        return has(`SELECT 1 FROM invites WHERE created_by = ${userId}`);
      default:
        return false; // done by pressing
    }
  }

  /**
   * Marks a mission done, and moves its card to the end. With the last, the tutorial is over and its board goes:
   * then it says `all`, and `ended` is for after the transaction.
   */
  function finish(userId: number, key: MissionKey): false | 'one' | 'all' {
    const m = get<MissionRow>('SELECT * FROM missions WHERE user_id = ? AND key = ? AND done_at IS NULL', userId, key);
    if (!m) return false;
    run('UPDATE missions SET done_at = ? WHERE user_id = ? AND key = ?', now(), userId, key);
    const boardId = boardOf(userId);
    if (m.card_id && boardId) {
      const done = columnsOf(boardId).find((k) => k.isDone);
      const from = get<{ column_id: number }>('SELECT column_id FROM cards WHERE id = ?', m.card_id)?.column_id;
      if (done && from !== undefined && from !== done.id) {
        run('UPDATE cards SET column_id = ?, position = ? WHERE id = ?', done.id, lastPlace(null, done.id), m.card_id);
        noteWork(m.card_id, from);
        touch(m.card_id);
      }
    }
    if (boardId) advance(userId, boardId);
    if (get('SELECT 1 FROM missions WHERE user_id = ? AND done_at IS NULL', userId)) return 'one';
    run("UPDATE users SET tutorial = 'done' WHERE id = ?", userId);
    run('DELETE FROM boards WHERE tutorial_of = ?', userId);
    return 'all';
  }

  /** After the last mission: the files of the board that went, and the boards to show. */
  function ended(boardId: number | null) {
    x.sweepFiles();
    emit({ type: 'boards' });
    if (boardId !== null) emit({ type: 'board', boardId });
  }

  /** Sees what has been done since last time, and tells where the user is. */
  function check(userId: number): Tutorial {
    const state = (get<{ tutorial: string | null }>('SELECT tutorial FROM users WHERE id = ?', userId)?.tutorial ?? null) as Tutorial['state'];
    const boardId = boardOf(userId);
    if (state === 'on' && boardId !== null) {
      const open = missionsOf(userId).filter((m) => !m.done_at) as { key: MissionKey }[];
      let advanced = false;
      const done = tx(db, () => {
        const done = open.map(({ key }) => isDone(key, userId, boardId) && finish(userId, key));
        advanced = !!advance(userId, boardId);
        return done;
      });
      if (done.includes('all')) ended(boardId);
      else if (advanced || done.some(Boolean)) emit({ type: 'board', boardId });
    }
    return stateOf(userId);
  }

  function stateOf(userId: number): Tutorial {
    const boardId = boardOf(userId);
    const numbers = new Map(all<{ id: number; number: number }>('SELECT c.id, c.number FROM missions m JOIN cards c ON c.id = m.card_id WHERE m.user_id = ?', userId).map((r) => [r.id, r.number]));
    const practice = boardId === null ? undefined : get<{ id: number }>(
      `SELECT id FROM cards WHERE board_id = ? AND parent_id IS NULL AND id NOT IN (SELECT card_id FROM missions WHERE user_id = ? AND card_id IS NOT NULL) ORDER BY id DESC LIMIT 1`,
      boardId, userId,
    );
    return {
      state: (get<{ tutorial: string | null }>('SELECT tutorial FROM users WHERE id = ?', userId)?.tutorial ?? null) as Tutorial['state'],
      boardId,
      missions: missionsOf(userId).map((r) => ({ key: r.key as MissionKey, isDone: !!r.done_at, cardNumber: (r.card_id && numbers.get(r.card_id)) ?? null })),
      practiceCardId: practice?.id ?? null,
    };
  }

  /**
   * Starts it: again where it was left when it was put off, or from the start when it was done. A board that was
   * deleted is made again, with the missions from the start.
   */
  function start(userId: number) {
    tx(db, () => {
      const state = get<{ tutorial: string | null }>('SELECT tutorial FROM users WHERE id = ?', userId)?.tutorial;
      if (state === 'done') run('DELETE FROM boards WHERE tutorial_of = ?', userId);
      if (boardOf(userId) === null) run('DELETE FROM missions WHERE user_id = ?', userId);
      run("UPDATE users SET tutorial = 'on' WHERE id = ?", userId);
    });
    x.sweepFiles();
    ensure(userId);
  }

  /** Puts it off: its board goes, and what was done with it; started again, it is from the start. */
  function putOff(userId: number) {
    const boardId = boardOf(userId);
    tx(db, () => {
      run("UPDATE users SET tutorial = 'later' WHERE id = ? AND tutorial IN ('on', 'offer')", userId);
      if (get("SELECT 1 FROM users WHERE id = ? AND tutorial = 'later'", userId)) {
        run('DELETE FROM boards WHERE tutorial_of = ?', userId);
        run('DELETE FROM missions WHERE user_id = ?', userId);
      }
    });
    if (boardId !== null) ended(boardId);
  }

  return { ensure, check, finish, ended, putOff, start, boardOf };
}
