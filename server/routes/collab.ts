import type { Context } from 'hono';
import * as Y from 'yjs';
import { z } from 'zod';
import type { ServerEvent } from '../../shared/types.ts';
import { type App, type Env, fail } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { tx } from '../db.ts';
import type { CardRow } from '../rows.ts';
import { isDocs } from './pages.ts';
import { noteWriter, sessionOf, sharedBodyOf } from '../collab.ts';

/** The most one change, or a page as a whole when it is first put in, may weigh: pictures are files, not in here. */
const MAX_UPDATE = 4 * 1024 * 1024;
/** Where who is on a page and where their cursor is, which is small. */
const MAX_PRESENCE = 16 * 1024;
/** After this many changes, the page is put together again into one state, which also lets go of what was deleted. */
const COMPACT_AT = 200;

/** A change of Yjs, as base64, which is read before it is kept: what is not one is turned away. */
const update = z.string().min(1).max(Math.ceil((MAX_UPDATE * 4) / 3) + 4);
/** Which open page sent it, so that it does not take its own change back. */
const client = z.string().min(1).max(64);

const bytesOf = (base64: string) => {
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  if (!bytes.length) throw fail(400, '공동 편집 변경이 비어 있습니다.');
  if (bytes.length > MAX_UPDATE) throw fail(413, '한 번에 보낸 변경이 너무 큽니다.');
  try {
    Y.decodeUpdate(bytes);
  } catch {
    throw fail(400, '공동 편집 변경을 읽을 수 없습니다.');
  }
  return bytes;
};
const base64Of = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** Writing a page of a board of documents by many at once, as Yjs does it, over the requests and events Mira has. */
export function collabRoutes(app: App, x: Ctx) {
  const { db, get, run, now, listeners, sees, body } = x;

  /** A page that the user may `act` on. Cards of task boards are written one at a time, as before. */
  const pageRow = (c: Context<Env>, act: 'see' | 'work') => {
    const card = x.cardRow(c, act);
    if (!isDocs(x, card.board_id)) throw fail(400, '공동 편집은 문서 보드의 페이지에서만 됩니다.');
    return card;
  };
  /** Tells whoever sees the page, and nobody else, as what is sent is the text itself. */
  const tell = (card: CardRow, e: ServerEvent) => {
    const may = new Map<number, boolean>();
    listeners.forEach((userId, send) => {
      if (!may.has(userId)) may.set(userId, sees(card, userId));
      if (may.get(userId)) send(e);
    });
  };
  /** Puts the state and the changes after it together into one, letting go of what was deleted, once they are many. */
  const compact = (cardId: number) => {
    const count = get<{ n: number }>('SELECT COUNT(*) AS n FROM card_yupdates WHERE card_id = ?', cardId)!.n;
    if (count < COMPACT_AT) return;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, sharedBodyOf(x, cardId)!);
    const state = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    tx(db, () => {
      run('UPDATE card_ydocs SET state = ?, updated_at = ? WHERE card_id = ?', state, now(), cardId);
      run('DELETE FROM card_yupdates WHERE card_id = ?', cardId);
    });
  };

  /** The page as Yjs has it, or null when nobody has opened it so since its body was last written another way. */
  app.get('/api/cards/:id/collab', (c) => {
    const card = pageRow(c, 'see');
    const state = sharedBodyOf(x, card.id);
    c.header('Cache-Control', 'no-store');
    return c.json({ state: state && base64Of(state), session: sessionOf(x, card.id) });
  });

  /**
   * The first to open a page puts its body in, made from the JSON. Whoever comes second, at the same time, is told
   * what the first put in, so the body is never there twice.
   */
  app.post('/api/cards/:id/collab/seed', async (c) => {
    const card = pageRow(c, 'work');
    const p = await body(c, z.object({ update }));
    const bytes = bytesOf(p.update);
    const seeded = tx(db, () => Number(run('INSERT OR IGNORE INTO card_ydocs (card_id, session, state, updated_at) VALUES (?, ?, ?, ?)', card.id, crypto.randomUUID(), bytes, now()).changes) > 0);
    return c.json({ seeded, state: seeded ? p.update : base64Of(sharedBodyOf(x, card.id)!), session: sessionOf(x, card.id) });
  });

  /** A change someone made, kept and passed on to the others on the page as it is. */
  app.post('/api/cards/:id/collab', async (c) => {
    const card = pageRow(c, 'work');
    const p = await body(c, z.object({ update, client }));
    const bytes = bytesOf(p.update);
    if (!get('SELECT 1 FROM card_ydocs WHERE card_id = ?', card.id)) throw fail(409, '페이지를 다시 불러와야 합니다. 그사이 다른 방법으로 본문이 바뀌었습니다.');
    tx(db, () => {
      run('INSERT INTO card_yupdates (card_id, data) VALUES (?, ?)', card.id, bytes);
      noteWriter(x, card.id, c.get('user').id, bytes);
    });
    tell(card, { type: 'collab', cardId: card.id, update: p.update, client: p.client });
    compact(card.id);
    return c.json({ ok: true });
  });

  /** Who is on the page and where their cursor is, for the others there. Kept nowhere. */
  app.post('/api/cards/:id/collab/presence', async (c) => {
    const card = pageRow(c, 'see');
    const p = await body(c, z.object({ state: z.string().min(1).max(Math.ceil((MAX_PRESENCE * 4) / 3) + 4), client }));
    tell(card, { type: 'collab-presence', cardId: card.id, state: p.state, client: p.client });
    return c.json({ ok: true });
  });
}
