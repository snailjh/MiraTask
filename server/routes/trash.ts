import type { Context } from 'hono';
import { type TrashItem } from '../../shared/types.ts';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';

type TrashRow = { id: number; board_id: number; card_id: number; number: number; title: string; subtasks: number; deleted_by: number | null; deleted_at: string; file_ids: string; snapshot: string };

const GONE = '휴지통에서 카드를 찾을 수 없습니다. 이미 되살렸거나 30일이 지나 지워졌을 수 있습니다.';

/** The trash of each board: the cards deleted there in the last 30 days, which can be put back. */
export function trashRoutes(app: App, x: Ctx) {
  const { db, get, all, run, emit, trash, emptyTrash, sweepFiles, openBoardRow, owns, viewsOnly, lookOnly, rowOf, seesBoard, webhooks } = x;

  /** Who deleted the card, the owner of its board and a 슈퍼관리자. */
  const mayRestore = (r: TrashRow, userId: number) => r.deleted_by === userId || owns(rowOf('boards', r.board_id)!, userId);

  app.get('/api/boards/:id/trash', (c) => {
    const board = openBoardRow(c);
    emptyTrash();
    const me = c.get('user').id;
    return c.json<TrashItem[]>(
      all<TrashRow>('SELECT id, board_id, card_id, number, title, subtasks, deleted_by, deleted_at FROM card_trash WHERE board_id = ? ORDER BY id DESC', board.id).map((r) => ({
        id: r.id, number: r.number, title: r.title, subtasks: r.subtasks, deletedBy: r.deleted_by, deletedAt: r.deleted_at, mayRestore: mayRestore(r, me),
      })),
    );
  });

  /** A card in the trash of a board that the user sees and works on, and that they may put back. */
  const trashRow = (c: Context<Env>) => {
    const r = get<TrashRow>('SELECT * FROM card_trash WHERE id = ?', Number(c.req.param('id')) || 0);
    const me = c.get('user').id;
    const board = r && rowOf('boards', r.board_id);
    if (!r || !board || (board.personal_of ? board.personal_of !== me : !seesBoard(board.id, me))) throw fail(404, GONE);
    if (!mayRestore(r, me)) throw fail(403, '카드를 지운 사람이나 보드 오너만 되살리거나 영구 삭제할 수 있습니다.');
    if (!board.personal_of && viewsOnly(board.id, me)) throw fail(403, lookOnly(board.id));
    return { r, board };
  };

  app.post('/api/trash/:id/restore', (c) => {
    const { r, board } = trashRow(c);
    if (board.closed_at) throw fail(409, '닫힌 보드에는 카드를 되살릴 수 없습니다. 보드를 다시 연 뒤에 되살려 주세요.');
    const cardId = (() => {
      db.exec('BEGIN');
      try {
        const id = trash.putBack(JSON.parse(r.snapshot), r.card_id);
        run('DELETE FROM card_trash WHERE id = ?', r.id);
        db.exec('COMMIT');
        return id;
      } catch (e) {
        db.exec('ROLLBACK');
        console.error(e);
        throw fail(409, '카드를 되살리지 못했습니다. 보드가 많이 바뀌었을 수 있습니다.');
      }
    })();
    emit({ type: 'board', boardId: board.id });
    webhooks.card(c, 'card.created', cardId, { restored: true });
    const card = rowOf('cards', cardId)!;
    return c.json({ cardId, number: card.number });
  });

  app.delete('/api/trash/:id', (c) => {
    const { r, board } = trashRow(c);
    run('DELETE FROM card_trash WHERE id = ?', r.id);
    sweepFiles();
    emit({ type: 'board', boardId: board.id });
    return c.json({ ok: true });
  });
}

