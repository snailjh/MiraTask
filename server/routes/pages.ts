import { z } from 'zod';
import { placeNextTo } from '../../shared/order.ts';
import type { Backlink } from '../../shared/types.ts';
import type { Context } from 'hono';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { CardRow } from '../rows.ts';

/** What says that a card is a page of a board of documents, and not work. */
export const isDocs = (x: Pick<Ctx, 'rowOf'>, boardId: number) => x.rowOf('boards', boardId)?.kind === 'docs';

/** The place after the last page under `parentId`, or at the top. */
export const lastPage = (x: Pick<Ctx, 'get'>, boardId: number, parentId: number | null) =>
  x.get<{ place: number }>('SELECT COALESCE(MAX(page_position), -1) + 1 AS place FROM cards WHERE board_id = ? AND page_parent_id IS ?', boardId, parentId)!.place;

/**
 * Before a page goes, by deleting or to another board: the pages under it take its place among the pages beside it,
 * in their order. Nothing under it is lost.
 */
export function liftPagesUnder(x: Pick<Ctx, 'all' | 'run'>, card: Pick<CardRow, 'id' | 'board_id' | 'page_parent_id'>) {
  const under = x.all<{ id: number }>('SELECT id FROM cards WHERE page_parent_id = ? ORDER BY page_position, id', card.id).map((r) => r.id);
  if (!under.length) return;
  const beside = x.all<{ id: number }>('SELECT id FROM cards WHERE board_id = ? AND page_parent_id IS ? ORDER BY page_position, id', card.board_id, card.page_parent_id).map((r) => r.id);
  const order = beside.flatMap((id) => (id === card.id ? under : [id]));
  order.forEach((id, i) => x.run('UPDATE cards SET page_parent_id = ?, page_position = ? WHERE id = ?', card.page_parent_id, i, id));
}

/** A page that may be put under another of the same board, which is not under it. */
function parentFor(x: Ctx, card: CardRow, parentId: number | null) {
  if (parentId === null) return null;
  const parent = x.get<CardRow>('SELECT * FROM cards WHERE id = ? AND board_id = ?', parentId, card.board_id);
  if (!parent) throw fail(400, '상위 페이지를 찾을 수 없습니다.');
  for (let at: CardRow | undefined = parent; at; at = at.page_parent_id === null ? undefined : x.rowOf('cards', at.page_parent_id)) {
    if (at.id === card.id) throw fail(400, '페이지를 그 아래의 페이지로 옮길 수 없습니다.');
  }
  return parent.id;
}

/** The tree of pages of a board of documents: where each one is, and what points to a page. */
export function pageRoutes(app: App, x: Ctx) {
  const { db, all, run, emit, body, cardRow, sees, touch, now, listeners } = x;

  /** Puts a page among the user's favorites, or takes it out: theirs alone. Their other windows show it too. */
  const star = (isStarred: boolean) => (c: Context<Env>) => {
    const card = cardRow(c, 'see');
    if (!isDocs(x, card.board_id)) throw fail(400, '즐겨찾기는 문서 보드의 페이지에만 넣을 수 있습니다.');
    const me = c.get('user').id;
    if (isStarred) run('INSERT OR IGNORE INTO card_stars (user_id, card_id, created_at) VALUES (?, ?, ?)', me, card.id, now());
    else run('DELETE FROM card_stars WHERE user_id = ? AND card_id = ?', me, card.id);
    listeners.forEach((who, send) => who === me && send({ type: 'board', boardId: card.board_id }));
    return c.json({ ok: true });
  };
  app.put('/api/cards/:id/star', star(true));
  app.delete('/api/cards/:id/star', star(false));

  /** Puts a page under another, or at the top, next to one of the pages there. */
  app.post('/api/cards/:id/page', async (c) => {
    const card = cardRow(c, 'work');
    if (!isDocs(x, card.board_id)) throw fail(400, '문서 보드의 페이지만 옮길 수 있습니다.');
    const p = await body(c, z.object({ parentId: z.number().int().nullable(), afterId: z.number().int().nullable().optional(), beforeId: z.number().int().nullable().optional() }));
    tx(db, () => {
      const parentId = parentFor(x, card, p.parentId);
      const siblings = all<{ id: number }>('SELECT id FROM cards WHERE board_id = ? AND page_parent_id IS ? AND id <> ? ORDER BY page_position, id', card.board_id, parentId, card.id).map((r) => r.id);
      const order = placeNextTo(siblings, card.id, { afterId: p.afterId, beforeId: p.beforeId });
      order.forEach((id, i) => run('UPDATE cards SET page_position = ?, page_parent_id = ? WHERE id = ?', i, parentId, id));
      touch(card.id);
    });
    emit({ type: 'board', boardId: card.board_id });
    return c.json({ ok: true });
  });

  /**
   * The pages and cards whose text links to this one, on the boards the user sees: what an address of it in a body
   * leads from. Some cards of the own board of someone else are not seen, and so not told of.
   */
  app.get('/api/cards/:id/backlinks', (c) => {
    const card = cardRow(c, 'see');
    const me = c.get('user').id;
    const address = `/b/${card.board_id}/${card.number}`;
    const rows = all<CardRow & { board_name: string; board_kind: string; board_owner: number | null }>(
      `SELECT c.*, b.name AS board_name, b.kind AS board_kind, b.personal_of AS board_owner FROM cards c JOIN boards b ON b.id = c.board_id
       WHERE c.id <> ? AND (instr(c.description, ?) > 0 OR instr(c.description, ?) > 0) ORDER BY c.updated_at DESC LIMIT 50`,
      card.id, `${address}"`, `${address}/`,
    );
    return c.json<Backlink[]>(
      rows.filter((r) => sees(r, me)).map((r) => ({ id: r.id, boardId: r.board_id, number: r.number, title: r.title, boardName: x.nameOf({ name: r.board_name, personal_of: r.board_owner }, me), isPage: r.board_kind === 'docs' })),
    );
  });
}
