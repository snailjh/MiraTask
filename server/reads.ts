import { daysOf, type Step } from '../shared/process.ts';
import { type Card, type CardStep, type Column, type Given, type Label, stageOf } from '../shared/types.ts';
import { seenBoard } from './access.ts';
import type { Core, Row } from './core.ts';
import type { BoardRow } from './rows.ts';

/** Cards as the pages show them. */
export function makeReads(x: Core) {
  const { all, remembered, nameOf } = x;

  const toStep = (r: Row): CardStep | null =>
    r.run_id ? { runId: r.run_id, name: r.run_name, step: r.step, total: r.run_steps, isCritical: !!r.is_critical, slack: r.slack, planned: { from: r.plan_from, to: r.plan_to } } : null;
  /**
   * The earlier steps of its process that keep a card from being started: those it waits for, and those that the
   * steps it begins together with wait for.
   */
  const unfinishedBefore = (cardId: number) =>
    all(
      `WITH RECURSIVE gate(id) AS (SELECT ? UNION SELECT l.after_id FROM card_links l JOIN gate ON l.card_id = gate.id WHERE l.together = 1)
       SELECT DISTINCT a.number, a.title, a.step, a.id FROM card_links l JOIN gate ON l.card_id = gate.id JOIN cards a ON a.id = l.after_id
         JOIN columns k ON k.id = a.column_id
       WHERE l.together = 0 AND k.is_done = 0 ORDER BY a.step, a.id`,
      cardId,
    ).map((r) => ({ number: r.number, title: r.title })) as { number: number; title: string }[];
  /** The cards that fit a condition on `c`, in the order of their board. */
  function cardsWhere(where: string, ...args: (string | number)[]): Card[] {
    const listed = (sql: string) => {
      const byCard = new Map<number, number[]>();
      for (const r of all(sql, ...args)) byCard.set(r.card_id, [...(byCard.get(r.card_id) ?? []), r.id]);
      return byCard;
    };
    const labelIds = listed(`SELECT l.card_id, l.label_id AS id FROM card_labels l JOIN cards c ON c.id = l.card_id WHERE ${where} ORDER BY l.position, l.label_id`);
    const aiLabelIds = listed(`SELECT l.card_id, l.label_id AS id FROM card_labels l JOIN cards c ON c.id = l.card_id WHERE l.by_ai = 1 AND (${where})`);
    const after = listed(`SELECT l.card_id, l.after_id AS id FROM card_links l JOIN cards c ON c.id = l.card_id WHERE ${where} ORDER BY l.after_id`);
    const together = listed(`SELECT l.card_id, l.after_id AS id FROM card_links l JOIN cards c ON c.id = l.card_id WHERE l.together = 1 AND (${where}) ORDER BY l.after_id`);
    return all(
      `SELECT c.*, r.name AS run_name, r.steps AS run_steps, (SELECT kind FROM boards WHERE id = c.board_id) AS board_kind,
         (SELECT COUNT(*) FROM comments m WHERE m.card_id = c.id) AS comment_count,
         (SELECT COUNT(*) FROM files f WHERE f.card_id = c.id) AS file_count
       FROM cards c LEFT JOIN process_runs r ON r.id = c.run_id WHERE ${where}
       ORDER BY CASE WHEN c.parent_id IS NULL THEN c.column_id END, c.position, c.id`,
      ...args,
    ).map((r) => ({
      id: r.id,
      number: r.number,
      parentId: r.parent_id,
      // Only a page of a board of documents is somewhere in a tree.
      ...(r.board_kind === 'docs' && { pageParentId: r.page_parent_id, pagePosition: r.page_position }),
      columnId: r.column_id,
      title: r.title,
      priority: r.priority,
      dueDate: r.due_date,
      dueFrom: r.due_from,
      startDate: r.start_date,
      doneDate: r.done_date,
      createdBy: r.created_by,
      assigneeId: r.assignee_id,
      labelIds: labelIds.get(r.id) ?? [],
      aiLabelIds: aiLabelIds.get(r.id) ?? [],
      checkDone: r.check_done,
      checkTotal: r.check_total,
      commentCount: r.comment_count,
      fileCount: r.file_count,
      updatedAt: r.updated_at,
      process: toStep(r),
      after: after.get(r.id) ?? [],
      ...(together.has(r.id) && { together: together.get(r.id) }),
    }));
  }

  /** What someone does on other boards, on the board `own` of theirs. What is done stays for two weeks. */
  function guests(own: BoardRow): (Card & { position: number })[] {
    const me = own.personal_of as number;
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    type Found = { id: number; parent_id: number | null; column_id: number; due_date: string | null; board_id: number; name: string; personal_of: number | null; parent_title: string | null; parent_for: number | null; is_process: number };
    const found = new Map(
      all<Found>(
        `SELECT c.id, c.parent_id, c.column_id, c.due_date, b.id AS board_id, b.name, b.personal_of, p.title AS parent_title, p.assignee_id AS parent_for,
           EXISTS (SELECT 1 FROM process_runs r WHERE r.board_id = b.id AND r.card_id IS NULL) AS is_process
         FROM cards c JOIN boards b ON b.id = c.board_id JOIN columns k ON k.id = c.column_id LEFT JOIN cards p ON p.id = c.parent_id
         WHERE c.board_id <> ? AND b.tutorial_of IS NULL AND b.closed_at IS NULL AND ((c.assignee_id = ? AND (k.is_done = 0 OR c.updated_at > ?)) OR p.assignee_id = ?)`,
        own.id, me, since, me,
      ).map((r) => [r.id, r]),
    );
    const columns = columnsOf(own.id);
    const columnsThere = remembered(columnsOf);
    const places = new Map<number, Row>(
      all('SELECT g.* FROM guest_places g JOIN columns k ON k.id = g.column_id WHERE k.board_id = ?', own.id).map((g) => [g.card_id, g]),
    );
    const labels = new Map(all('SELECT id, name, color FROM labels').map((l) => [l.id as number, l as Label]));
    return cardsWhere('c.board_id <> ? AND (c.assignee_id = ? OR c.parent_id IN (SELECT id FROM cards WHERE assignee_id = ?))', own.id, me, me)
      .flatMap((card): (Card & { position: number })[] => {
        const r = found.get(card.id);
        if (!r) return [];
        const place = places.get(card.id);
        const stage = stageOf(columnsThere(r.board_id), card.columnId);
        // Where it was put, unless it has moved on since.
        const fits = columns.filter((k) => stageOf(columns, k.id) === stage);
        const column = fits.find((k) => k.id === place?.column_id) ?? fits[0] ?? columns[0];
        if (!column) return [];
        // It lies under its card when that one is shown too.
        const isUnder = found.has(card.parentId ?? 0);
        if (!isUnder && card.assigneeId !== me) return [];
        return [{
          ...card,
          parentId: isUnder ? card.parentId : null,
          columnId: column.id,
          position: column.id === place?.column_id ? place.position : Infinity,
          from: {
            boardId: r.board_id, boardName: nameOf(r, me), isProcess: !!r.is_process, parentTitle: isUnder ? null : r.parent_title,
            labels: card.labelIds.map((id) => labels.get(id)!), waitsFor: card.process ? unfinishedBefore(card.id) : [],
          },
        }];
      })
      .sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || a.id - b.id);
  }

  /**
   * What someone has written and others do, the latest news first. What is done stays for two weeks.
   * Also what nobody does yet, as its author has to find someone. That of their own board is on it anyway. Pages of
   * boards of documents are nobody's work to do, and none is given them.
   */
  function givenBy(me: number): Given[] {
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const boards = new Map(
      all<BoardRow & { is_process: number }>('SELECT b.*, EXISTS (SELECT 1 FROM process_runs r WHERE r.board_id = b.id AND r.card_id IS NULL) AS is_process FROM boards b').map((b) => [b.id, b]),
    );
    const rows = all(
      `SELECT c.id, c.board_id, p.title AS parent_title
       FROM cards c JOIN boards b ON b.id = c.board_id JOIN columns k ON k.id = c.column_id LEFT JOIN cards p ON p.id = c.parent_id
       WHERE c.created_by = ? AND b.kind <> 'docs' AND b.closed_at IS NULL AND (c.assignee_id <> ? OR (c.assignee_id IS NULL AND b.personal_of IS NULL AND k.is_done = 0)) AND ${seenBoard('b')} AND (k.is_done = 0 OR c.updated_at > ?)
       ORDER BY c.updated_at DESC, c.id DESC LIMIT 50`,
      me, me, me, since,
    );
    // All at once, and the columns of each board once.
    const cards = new Map(cardsWhere(`c.id IN (${rows.map(() => '?').join() || 'NULL'})`, ...rows.map((r) => r.id as number)).map((c) => [c.id, c]));
    const columnsThere = remembered(columnsOf);
    return rows.map((r) => {
      const board = boards.get(r.board_id)!;
      const card = cards.get(r.id)!;
      return {
        ...card,
        columns: columnsThere(board.id),
        from: {
          boardId: board.id, boardName: nameOf(board, me), isProcess: !!board.is_process, parentTitle: r.parent_title,
          labels: [], waitsFor: card.process ? unfinishedBefore(card.id) : [],
        },
      };
    });
  }

  const columnsOf = (boardId: number) =>
    all('SELECT * FROM columns WHERE board_id = ? ORDER BY position', boardId).map((r): Column => ({ id: r.id, name: r.name, isDone: !!r.is_done, color: r.color }));

  /** The cards on someone's own board, with those of other boards among them. */
  function cardsOnOwn(b: BoardRow): Card[] {
    const positions = new Map(all('SELECT id, position FROM cards WHERE board_id = ?', b.id).map((r) => [r.id as number, r.position as number]));
    return [...cardsWhere('c.board_id = ?', b.id).map((c) => ({ ...c, position: positions.get(c.id)! })), ...guests(b)]
      .sort((x, y) => (x.position === y.position ? 0 : x.position - y.position))
      .map(({ position: _, ...card }) => card);
  }
  /** The steps of a process that is being carried out, which are its cards. */
  const stepsOf = (runId: number): Step[] =>
    cardsWhere('c.run_id = ?', runId)
      .sort((a, b) => a.process!.step - b.process!.step)
      .map((c) => ({ id: c.id, title: c.title, note: '', assigneeId: c.assigneeId, days: daysOf(c), after: c.after, ...(c.together && { together: c.together }), from: c.dueFrom?.slice(0, 10), to: c.dueDate }));

  return { toStep, unfinishedBefore, cardsWhere, guests, givenBy, columnsOf, cardsOnOwn, stepsOf };
}
export type Reads = ReturnType<typeof makeReads>;
